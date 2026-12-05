/**
 * «Modo WhatsApp» (CHATWOOT_MODO_WHATSAPP_CONTAS): desligado (padrão) o `menu.js` sai BYTE A BYTE igual ao de antes; ligado o bloco entra no fim, independente, parseia,
 * só liga na conta da lista, só mexe em CSS/atributo e na gaveta do contato (uma vez), e o CSS inteiro fica escopado em `html[data-dd-wa]`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { modoWhatsappJs, modoWhatsappContas, modoWhatsappLigado, CSS_MODO_WHATSAPP } = await import('./chatwoot-modo-whatsapp.js');
const { montarMenuJs } = await import('../controllers/funil.controller.js');
const { seloSofiaJs } = await import('./chatwoot-selo-sofia.js');

const CHAVE = 'CHATWOOT_MODO_WHATSAPP_CONTAS';
const DOMINIOS = { 'x.exemplo.test': 5 };

function comChave<T>(valor: string | undefined, fn: () => T): T {
  const salvo = process.env[CHAVE];
  try {
    if (valor === undefined) delete process.env[CHAVE];
    else process.env[CHAVE] = valor;
    return fn();
  } finally {
    if (salvo === undefined) delete process.env[CHAVE];
    else process.env[CHAVE] = salvo;
  }
}

test('a lista de contas: só inteiros positivos, únicos e em ordem; lixo, vazio e «0» não ligam nada', () => {
  assert.deepEqual(modoWhatsappContas({ [CHAVE]: '7, 1,7,abc,,0,-3,1.5,  12 ' }), [1, 7, 12]);
  for (const v of [undefined, '', ' ', '0', 'true', '*', 'todas', ',,', 'a,b']) {
    assert.deepEqual(modoWhatsappContas(v === undefined ? {} : { [CHAVE]: v }), [], `com ${JSON.stringify(v)}`);
    assert.equal(modoWhatsappLigado(v === undefined ? {} : { [CHAVE]: v }), false);
    assert.equal(modoWhatsappJs(v === undefined ? {} : { [CHAVE]: v }), '');
  }
  assert.equal(modoWhatsappLigado({ [CHAVE]: '3' }), true);
});

test('a chave aceita «2,1» (rollout: conta 2 primeiro, a 1 depois): liga as duas e deixa a conta 3 de fora', () => {
  assert.deepEqual(modoWhatsappContas({ [CHAVE]: '2,1' }), [1, 2]);
  assert.deepEqual(modoWhatsappContas({ [CHAVE]: '2' }), [2]);
  const js = modoWhatsappJs({ [CHAVE]: '2,1' });
  for (const [conta, liga] of [[2, true], [1, true], [3, false]] as const) {
    const n = navegador({ path: `/app/accounts/${conta}/conversations/1` });
    rodar(js, n);
    assert.equal(n.attrs.has('data-dd-wa'), liga, `conta ${conta}`);
  }
});

test('menu da esquerda aberto = painel flutuante: acima da lista (z-index), fundo sólido, anel + sombra; abre por atributo do JS (mouse, 120 ms) ou foco de TECLADO, nunca por :hover/:focus-within', () => {
  const regras = CSS_MODO_WHATSAPP.split('\n');
  const base = regras.find((l) => l.startsWith('html[data-dd-wa] aside:has(~main){width:64px'));
  const aberta = regras.find((l) => l.startsWith('html[data-dd-wa] aside:has(~main)[data-dd-wa-aberta],'));
  assert.ok(base && aberta);
  assert.ok(/background:var\(--dd-wa-trilho\)!important/.test(base), 'fundo sólido (variável sem transparência)');
  assert.equal([...CSS_MODO_WHATSAPP.matchAll(/--dd-wa-trilho:#[0-9A-Fa-f]{6}[;}]/g)].length, 3, 'trilho opaco no claro, no escuro e no menu azul-marinho (.dark)');
  const z = (l: string) => Number(/z-index:(\d+)/.exec(l)?.[1]);
  assert.ok(z(aberta!) > z(base!), 'aberto fica acima do estado recolhido');
  assert.ok(z(aberta!) > 55, 'e acima do botão «ir para o fim» (55); a gaveta do contato é 60 e fica do outro lado');
  assert.ok(aberta!.includes('box-shadow:var(--dd-wa-flutua)') && aberta!.includes('border-radius:0 16px 16px 0'), 'anel + sombra separam da lista');
  // a sombra existe NOS DOIS temas (cada linha de variáveis separada: a regex não pode atravessar `}`)
  const claro = regras.find((l) => l.startsWith('html[data-dd-wa]{--dd-wa-verde:'))!;
  const escuro = regras.find((l) => l.startsWith('html[data-dd-wa] body.dark{'))!;
  assert.match(claro, /--dd-wa-flutua:0 0 0 1px rgba\(11,20,26,\.18\),12px 0 36px rgba\(11,20,26,\.34\)[;}]/);
  assert.match(escuro, /--dd-wa-flutua:0 0 0 1px rgba\(255,255,255,\.16\),12px 0 36px rgba\(0,0,0,\.75\)\}`?$/);
  assert.ok(aberta!.includes('width:224px!important') && aberta!.includes('margin-right:-160px'), 'a lista não se mexe: a coluna do menu cresce com margem negativa');
  // o corte dos rótulos é só na <nav>: na <aside> inteira ele cortava o menu do perfil e o seletor de conta (suspensos de 320 px que passam da largura do menu)
  assert.ok(CSS_MODO_WHATSAPP.includes('aside:has(~main) nav{padding:0 12px 10px;gap:4px;overflow-x:clip}'), 'rótulos não aparecem fora do menu enquanto ele cresce');
  assert.ok(!/overflow(-x)?:(clip|hidden)/.test(base!) && !/overflow(-x)?:(clip|hidden)/.test(aberta!), 'a <aside> em si não corta');
  // o atraso é do JS (vale para o conteúdo também): nada de :hover abrindo o CSS nem transition-delay; e nada de :focus-within (ficava aberto depois do clique)
  assert.ok(!aberta!.includes(':hover') && !aberta!.includes('transition-delay'));
  assert.ok(!CSS_MODO_WHATSAPP.includes(':focus-within') && !/aside:has\(~main\):hover/.test(CSS_MODO_WHATSAPP));
  assert.ok(aberta!.includes(':has(:focus-visible)'));
  assert.ok(CSS_MODO_WHATSAPP.includes('aside:has(~main):not([data-dd-wa-aberta]):not(:has(:focus-visible)) nav a{'), 'o estado recolhido usa a mesma condição (rótulos só aparecem quando abriu)');
});

test('menu azul-marinho do DASHBOARD_SCRIPTS (classe `dark` na própria <aside>, mesmo no tema claro): as VARIÁVEIS do trilho são refeitas nela (ícone, realce, anel da bolinha), sem depender de seletor de fora', () => {
  const regra = CSS_MODO_WHATSAPP.split('\n').find((l) => l.startsWith('html[data-dd-wa] aside:has(~main).dark{'));
  assert.ok(regra, 'regra das variáveis na aside.dark');
  for (const v of ['--dd-wa-trilho:#0B122B', '--dd-wa-texto:#fff', '--dd-wa-texto2:rgba(255,255,255,.74)', '--dd-wa-hover:rgba(255,255,255,.1)']) assert.ok(regra!.includes(v), v);
  // o ícone, o realce e o anel da bolinha vermelha usam essas variáveis (nenhuma cor fixa clara/escura do trilho comum)
  assert.ok(CSS_MODO_WHATSAPP.includes('nav a svg,html[data-dd-wa] aside:has(~main) nav a [class*="i-lucide"]{color:var(--dd-wa-texto2)}'));
  assert.ok(CSS_MODO_WHATSAPP.includes('box-shadow:0 0 0 2px var(--dd-wa-trilho)'), 'o anel da bolinha acompanha o fundo do menu');
  assert.ok(!/aside:has\(~main\)\.dark nav/.test(CSS_MODO_WHATSAPP), 'sem regra de ícone solta para .dark');
});

test('menu: clique de MOUSE num link solta o foco (senão a próxima tecla o torna :focus-visible e o painel abre sozinho); Tab, campo de texto e Enter de teclado ficam', () => {
  const casos: Array<[string, 'link' | 'campo' | 'link-teclado', Record<string, unknown>, boolean]> = [
    ['clique de mouse no link: solta', 'link', { detail: 1 }, true],
    ['Enter do teclado no link (clique sem posição, detail 0): não solta', 'link', { detail: 0 }, false],
    ['foco que já é de teclado (Tab): não solta', 'link-teclado', { detail: 1 }, false],
  ];
  for (const [nome, foco, ev, solta] of casos) {
    const n = navegador({ path: '/app/accounts/4/conversations/3', foco });
    rodar(JS, n);
    n.evento('click', { target: n.link, ...ev });
    assert.equal(n.link.blurs, solta ? 1 : 0, nome);
  }
  // foco de clique que ficou no menu e o mouse sai SEM novo clique (ex.: clicou, o menu abriu, a pessoa foi para a lista): solta ao sair
  const sai = navegador({ path: '/app/accounts/4/conversations/3', foco: 'link' });
  rodar(JS, sai);
  sai.evento('mouseout', { target: sai.link, relatedTarget: sai.campo }); // de um item para outro dentro do menu: nada
  assert.equal(sai.link.blurs, 0);
  sai.evento('mouseout', { target: sai.link, relatedTarget: sai.fora });
  assert.equal(sai.link.blurs, 1, 'ao sair do menu o foco do mouse é solto');
  // botão do menu (Pastas, Canais, perfil): o Chrome também deixa o foco nele depois do clique
  const bt = navegador({ path: '/app/accounts/4/conversations/3', foco: 'botao' });
  rodar(JS, bt);
  bt.evento('click', { target: bt.botao, detail: 1 });
  assert.equal(bt.botao.blurs, 1, 'clique de mouse num BOTÃO do menu também solta o foco');
  const bt2 = navegador({ path: '/app/accounts/4/conversations/3', foco: 'botao' });
  rodar(JS, bt2);
  bt2.evento('click', { target: bt2.botao, detail: 0 }); // Enter/Espaço do teclado no botão
  assert.equal(bt2.botao.blurs, 0);
  const campo = navegador({ path: '/app/accounts/4/conversations/3', foco: 'campo' });
  rodar(JS, campo);
  campo.evento('click', { target: campo.campo, detail: 1 });
  campo.evento('mouseout', { target: campo.campo, relatedTarget: campo.fora });
  assert.equal(campo.campo.blurs, 0, 'o campo «Pesquisar» mantém o foco para digitar');
  const celular = navegador({ path: '/app/accounts/4/conversations/3', foco: 'link', larguraTela: 360 });
  rodar(JS, celular);
  celular.evento('click', { target: celular.link, detail: 1 });
  assert.equal(celular.link.blurs, 0, 'no celular o menu é o do Chatwoot: nada é mexido');
  const foraLista = navegador({ path: '/app/accounts/5/conversations/3', foco: 'link' });
  rodar(JS, foraLista);
  foraLista.evento('click', { target: foraLista.link, detail: 1 });
  assert.equal(foraLista.link.blurs, 0, 'conta fora da lista: nada é mexido');
});

test('o caminho do Chrome: clicar em «Conversas», tirar o mouse e apertar Esc NÃO deixa o painel de 224 px abrir (o foco do clique já foi solto)', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3', foco: 'link', mouseNoMenu: true });
  rodar(JS, n);
  n.evento('mouseover', { target: n.link, relatedTarget: n.fora });
  n.timers.forEach((f) => f()); // 120 ms: abriu pelo mouse
  assert.equal(n.aside.getAttribute('data-dd-wa-aberta'), '1');
  n.evento('click', { target: n.link, detail: 1 }); // clique que não troca de tela
  assert.equal(n.link.blurs, 1);
  n.evento('mouseout', { target: n.link, relatedTarget: n.fora }); // mouse sai do menu
  assert.equal(n.aside.hasAttribute('data-dd-wa-aberta'), false, 'fechou ao tirar o mouse');
  assert.equal((n.ctx.document as { activeElement: unknown }).activeElement, (n.ctx.document as { body: unknown }).body, 'nada ficou com foco dentro do menu');
  n.apertar({ key: 'Escape' }); // a tecla que, no Chrome, ligava o :focus-visible no link focado
  assert.equal((n.ctx.document as { activeElement: unknown }).activeElement, (n.ctx.document as { body: unknown }).body);
});

test('menu abre pelo mouse só depois de 120 ms em cima (quem só passa não abre) e fecha na hora; saída por dentro do menu não fecha', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3', mouseNoMenu: true });
  rodar(JS, n);
  n.evento('mouseover', { target: n.link, relatedTarget: n.fora });
  assert.equal(n.aside.hasAttribute('data-dd-wa-aberta'), false, 'ainda não abriu (conteúdo e largura abrem juntos, depois do atraso)');
  n.evento('mouseout', { target: n.link, relatedTarget: n.fora }); // só passou
  n.timers.forEach((f) => f());
  assert.equal(n.aside.hasAttribute('data-dd-wa-aberta'), false, 'passou sem parar: o temporizador foi cancelado');
  n.evento('mouseover', { target: n.link, relatedTarget: n.fora });
  n.timers.forEach((f) => f());
  assert.equal(n.aside.getAttribute('data-dd-wa-aberta'), '1');
  n.evento('mouseout', { target: n.link, relatedTarget: n.campo }); // de um item para outro DENTRO do menu
  assert.equal(n.aside.getAttribute('data-dd-wa-aberta'), '1');
  n.evento('mouseout', { target: n.link, relatedTarget: n.fora });
  assert.equal(n.aside.hasAttribute('data-dd-wa-aberta'), false);
  // rede de segurança: se um mouseout se perdeu e o mouse já não está no menu, a passada de 1 s fecha
  n.aside.setAttribute('data-dd-wa-aberta', '1');
  (n.aside as unknown as { matches: (q: string) => boolean }).matches = () => false;
  n.intervalos.forEach((f) => f());
  assert.equal(n.aside.hasAttribute('data-dd-wa-aberta'), false);
});

test('a abertura pelo mouse não depende de :hover (ele só se atualiza no quadro seguinte): vale o que os eventos de mouseover/mouseout disseram', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3' }); // o :hover de mentira responde «não»
  rodar(JS, n);
  n.evento('mouseover', { target: n.link, relatedTarget: n.fora });
  n.timers.forEach((f) => f());
  assert.equal(n.aside.getAttribute('data-dd-wa-aberta'), '1');
  const saiu = navegador({ path: '/app/accounts/4/conversations/3' });
  rodar(JS, saiu);
  saiu.evento('mouseover', { target: saiu.link, relatedTarget: saiu.fora });
  saiu.evento('mouseout', { target: saiu.link, relatedTarget: saiu.fora });
  saiu.timers.forEach((f) => f());
  assert.equal(saiu.aside.hasAttribute('data-dd-wa-aberta'), false, 'saiu antes dos 120 ms: não abre');
});

test('mouseover em algo FORA do menu (lista, quadro, iframe) fecha o painel mesmo que o mouseout do menu não tenha chegado', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3' });
  rodar(JS, n);
  n.evento('mouseover', { target: n.link, relatedTarget: n.fora });
  n.timers.forEach((f) => f());
  assert.equal(n.aside.getAttribute('data-dd-wa-aberta'), '1');
  n.evento('mouseover', { target: n.fora, relatedTarget: null }); // sem mouseout antes
  assert.equal(n.aside.hasAttribute('data-dd-wa-aberta'), false);
});

test('SEM a chave o menu.js sai BYTE A BYTE igual ao que sai sem o módulo; COM a chave o bloco entra no FIM, dentro do seu try, e o resto é o mesmo', () => {
  const sem = comChave(undefined, () => montarMenuJs('https://agente.exemplo.test', [], DOMINIOS));
  for (const v of ['', ' ', '0', 'abc']) assert.equal(comChave(v, () => montarMenuJs('https://agente.exemplo.test', [], DOMINIOS)), sem, `com ${JSON.stringify(v)} nada muda`);
  const com = comChave('5,9', () => montarMenuJs('https://agente.exemplo.test', [], DOMINIOS));
  const bloco = `;try{\n${modoWhatsappJs({ [CHAVE]: '5,9' })}\n}catch(e){}\n`;
  assert.ok(com.endsWith(bloco), 'o bloco é o último, no próprio try/catch');
  assert.equal(com.slice(0, com.length - bloco.length), sem, 'tirando o bloco, volta ao menu.js de sempre');
  assert.doesNotThrow(() => new Function(com), 'o arquivo inteiro parseia (erro de sintaxe derrubaria menu, assistente, guia e selo)');
  assert.ok(com.includes(seloSofiaJs().slice(0, 80)), 'o selo da Sofia segue no arquivo');
});

test('o CSS: toda regra é escopada em html[data-dd-wa] (sem o atributo nada muda), sem imagem/URL/fonte externa, sem marca de terceiros', () => {
  const linhas = CSS_MODO_WHATSAPP.split('\n').filter(Boolean);
  assert.ok(linhas.length > 20);
  for (const l of linhas) {
    if (l.startsWith('@media') || l === '}') continue;
    const seletores = l.slice(0, l.indexOf('{')).split(',');
    for (const s of seletores) assert.ok(s.trim().startsWith('html[data-dd-wa]'), `regra fora do escopo: ${s}`);
  }
  assert.ok(!/url\(|@import|@font-face|https?:\/\//i.test(CSS_MODO_WHATSAPP), 'nada externo');
  assert.ok(!/whatsapp|clinicpro|#25D366|#128C7E|#075E54/i.test(CSS_MODO_WHATSAPP.replace(/data-dd-wa/g, '')), 'sem o nome nem as cores da marca; só a paleta medida (tokens.json)');
  assert.ok(!/@font-face|font-display/i.test(CSS_MODO_WHATSAPP), 'a fonte deles não é baixada nem servida: só a pilha em texto');
  assert.ok(CSS_MODO_WHATSAPP.includes('--dd-wa-fonte:"Helvetica Neue",Helvetica,Arial,sans-serif'), 'a pilha de fontes de sistema');
  assert.ok(!/roboto/i.test(CSS_MODO_WHATSAPP), 'decisão do João: sem Roboto na pilha');
  // o Chatwoot põe a classe `dark` no <body> (não no <html>): o escuro tem de olhar o body
  assert.ok(CSS_MODO_WHATSAPP.includes('html[data-dd-wa] body.dark{'), 'tema escuro pelo body.dark');
  assert.ok(!/html\[data-dd-wa\]\.dark/.test(CSS_MODO_WHATSAPP), 'nada de html.dark (nunca liga)');
  // só a barra principal vira trilho: toda regra que cita <aside> o faz por `aside:has(~main)` (Captain, automações e painéis laterais também são <aside>)
  for (const l of CSS_MODO_WHATSAPP.split('\n')) for (const m of l.matchAll(/aside(?!:has\(~main\))/g)) assert.fail(`aside solto na regra: ${l.slice(0, 120)}`);
  assert.ok(CSS_MODO_WHATSAPP.includes('aside:has(~main)'));
  // o trilho de ícones só vale em tela de computador; no celular (360 px) vale o menu do próprio Chatwoot
  const aposMedia = CSS_MODO_WHATSAPP.slice(CSS_MODO_WHATSAPP.indexOf('@media (min-width:768px){'), CSS_MODO_WHATSAPP.indexOf('}\n@media (min-width:1300px)'));
  assert.ok(aposMedia.includes('aside:has(~main){width:64px!important'), 'o trilho está dentro do @media de 768 px');
  const fora = CSS_MODO_WHATSAPP.replace(aposMedia, '');
  assert.ok(!fora.includes('aside:has(~main){width:64px'), 'o trilho não vaza para o celular');
});

// ── o JavaScript, executado num navegador de mentira ────────────────────────────────────────────────────────────────────────────
type Despacho = { acao: string; dados: unknown };
type Msg = { id: number; created_at: number; message_type: number };
class No {
  attrs = new Map<string, string>();
  filhos: No[] = [];
  hidden = false;
  style: Record<string, string> = {};
  textContent = '';
  escutas: Record<string, Array<(e?: unknown) => void>> = {};
  clicks = 0;
  disabled = false;
  constructor(public tag = 'div', public props: Record<string, unknown> = {}) {}
  setAttribute(k: string, v: string) { this.attrs.set(k, v); }
  getAttribute(k: string) { return this.attrs.get(k) ?? null; }
  hasAttribute(k: string) { return this.attrs.has(k); }
  removeAttribute(k: string) { this.attrs.delete(k); }
  appendChild(e: No) { this.filhos.push(e); return e; }
  get firstChild() { return this.filhos[0] ?? null; }
  addEventListener(t: string, f: (e?: unknown) => void) { (this.escutas[t] ??= []).push(f); }
  click() { this.clicks++; (this.escutas.click ?? []).forEach((f) => f()); }
  querySelector(sel: string): No | null { return (this.props[sel] as No | undefined) ?? null; }
}
function navegador(opts: {
  path: string; search?: string; abertaNoChatwoot?: boolean; semStore?: boolean; storage?: Record<string, string>; top?: boolean;
  mensagens?: Msg[]; layout?: string; uiExtra?: Record<string, unknown>; semUi?: boolean; semUsuario?: boolean; botaoEnviar?: string; painel?: { scrollHeight: number; scrollTop: number; clientHeight: number }; larguraTela?: number; listaAberta?: boolean; janelaAberta?: boolean; foco?: 'link' | 'campo' | 'link-teclado' | 'botao' | 'nenhum'; mouseNoMenu?: boolean;
}) {
  const attrs = new Map<string, string>();
  const estilos: Array<{ textContent: string; attrs: Map<string, string> }> = [];
  const despachos: Despacho[] = [];
  const storage = { ...(opts.storage ?? {}) };
  const intervalos: Array<() => void> = [];
  // o servidor do Chatwoot 4.19.1 TROCA o ui_settings inteiro (sem merge): esta store de mentira faz o mesmo, para o teste pegar quem manda objeto parcial
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const estado: { ui: Record<string, any> } = { ui: opts.semUi ? {} : { is_contact_sidebar_open: opts.abertaNoChatwoot ?? false, ...(opts.layout ? { conversation_display_type: opts.layout } : {}), ...(opts.uiExtra ?? {}) } };
  const usuario: { id?: number } = opts.semUsuario ? {} : { id: 1 };
  const chat = { id: 3, messages: opts.mensagens ?? [] };
  const store = {
    getters: {
      get getUISettings() { return estado.ui; },
      get getCurrentUser() { return usuario; },
      getSelectedChat: opts.mensagens ? chat : null,
    },
    dispatch: (acao: string, dados: { uiSettings: Record<string, unknown> }) => {
      despachos.push({ acao, dados });
      estado.ui = { ...dados.uiSettings };
    },
  };
  const location = { pathname: opts.path, search: opts.search ?? '' };
  const html = {
    setAttribute: (k: string, v: string) => void attrs.set(k, v),
    getAttribute: (k: string) => attrs.get(k) ?? null,
    hasAttribute: (k: string) => attrs.has(k),
    removeAttribute: (k: string) => void attrs.delete(k),
    appendChild: (e: { textContent: string; attrs: Map<string, string> }) => void estilos.push(e),
  };
  // uma <div class="message-bubble-container"> por mensagem, com seu <time>
  const containers = (opts.mensagens ?? []).map((m) => {
    const c = new No('div'); c.setAttribute('data-message-id', String(m.id));
    c.props['time'] = new No('time'); return c;
  });
  const painel = opts.painel ? Object.assign(new No('ul'), { ...opts.painel, getBoundingClientRect: () => ({ right: 900, bottom: 560 }), scrollTo: (o: { top: number }) => { painelScrollTo.push(o.top); } }) : null;
  const painelScrollTo: number[] = [];
  const body = new No('body');
  const enviar = opts.botaoEnviar ? Object.assign(new No('button'), { textContent: opts.botaoEnviar }) : null;
  const escutasDoc: Record<string, Array<(e: unknown) => void>> = {};
  // menu da esquerda de mentira: <aside> com um link dentro; `foco` diz o que está focado e se o foco é «visível» (teclado) ou só de clique de mouse
  const link = { tag: 'A', blurs: 0, matches: (q: string) => (q === ':focus-visible' ? opts.foco === 'link-teclado' : false), blur: () => { link.blurs++; document.activeElement = document.body; }, closest: (q: string) => (q.split(',').includes('a') ? link : null) };
  // botão do menu («Pastas», «Canais»): em Chrome também deixa o foco depois do clique do mouse
  const botao = { tag: 'BUTTON', blurs: 0, matches: (q: string) => (q === ':focus-visible' ? false : false), blur: () => { botao.blurs++; document.activeElement = document.body; }, closest: (q: string) => (q.split(',').includes('button') ? botao : null) };
  const campo = { tag: 'INPUT', blurs: 0, matches: (q: string) => q.includes('input') || q === ':focus-visible', blur: () => { campo.blurs++; document.activeElement = document.body; }, closest: () => null };
  const fora = { tag: 'DIV', closest: () => null };
  const aside = Object.assign(new No('aside'), { contains: (x: unknown) => x === link || x === botao || x === campo || x === aside, matches: (q: string) => (q === ':hover' ? !!opts.mouseNoMenu : false) });
  const timers: Array<() => void> = [];
  const document = {
    documentElement: html,
    head: html,
    body,
    createElement: (tag: string) => {
      if (tag === 'style') { const e = { textContent: '', attrs: new Map<string, string>(), setAttribute(k: string, v: string) { e.attrs.set(k, v); } }; return e; }
      return new No(tag);
    },
    activeElement: (opts.foco === 'campo' ? campo : opts.foco === 'botao' ? botao : opts.foco === 'link' || opts.foco === 'link-teclado' ? link : null) as unknown,
    querySelector: (sel: string) => {
      if (sel === 'aside:has(~main)') return aside;
      if (sel.startsWith('style[')) return estilos[0] ?? null;
      if (sel === '.conversation-panel') return painel;
      return null;
    },
    querySelectorAll: (sel: string) => {
      if (sel === '.message-bubble-container[data-message-id]') return containers;
      if (sel === '[role="listbox"],[role="dialog"],[role="menu"],[aria-modal="true"],dialog[open]') return opts.janelaAberta ? [{ getClientRects: () => [1], closest: () => null }] : [];
      if (sel === '[role="listbox"]') return opts.listaAberta ? [{ getClientRects: () => [1] }] : [{ getClientRects: () => [] }];
      if (sel === '.reply-box button[type="submit"]') return enviar ? [enviar] : [];
      if (sel === '[data-dd-dia],[data-dd-hora],[data-dd-enviar],[data-dd-m]') return [...containers, ...containers.map((c) => c.props['time'] as No), ...(enviar ? [enviar] : [])].filter((e) => e.hasAttribute('data-dd-dia') || e.hasAttribute('data-dd-hora') || e.hasAttribute('data-dd-enviar') || e.hasAttribute('data-dd-m'));
      return [];
    },
    getElementById: (id: string) => (id === 'app' && !opts.semStore ? { __vue_app__: { config: { globalProperties: { $store: store } } } } : null),
    addEventListener: (t: string, f: (e: unknown) => void) => void (escutasDoc[t] ??= []).push(f),
  };
  const window: Record<string, unknown> = { matchMedia: (q: string) => ({ matches: q.includes('768') ? (opts.larguraTela ?? 1366) >= 768 : false }) };
  window.top = opts.top === false ? {} : window;
  const intl = { n: 0 };
  const IntlContado = {
    DateTimeFormat: function (...a: ConstructorParameters<typeof Intl.DateTimeFormat>) { intl.n++; return new Intl.DateTimeFormat(...a); },
    RelativeTimeFormat: function (...a: ConstructorParameters<typeof Intl.RelativeTimeFormat>) { intl.n++; return new Intl.RelativeTimeFormat(...a); },
  };
  const ctx = {
    Intl: IntlContado,
    window,
    document,
    location,
    localStorage: {
      getItem: (k: string) => storage[k] ?? null,
      setItem: (k: string, v: string) => void (storage[k] = v),
      removeItem: (k: string) => void delete storage[k],
    },
    setInterval: (fn: () => void) => void intervalos.push(fn),
    setTimeout: (fn: () => void) => { timers.push(fn); return timers.length; },
    clearTimeout: (id: number) => { if (timers[id - 1]) timers[id - 1] = () => {}; },
  };
  // teclado: devolve o que o evento fez
  const apertar = (e: Record<string, unknown>) => {
    const r = { prevenido: false, parou: false };
    const ev = { isComposing: false, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...e, preventDefault: () => { r.prevenido = true; }, stopImmediatePropagation: () => { r.parou = true; } };
    (escutasDoc.keydown ?? []).forEach((f) => f(ev));
    return r;
  };
  const evento = (tipo: string, e: Record<string, unknown>) => (escutasDoc[tipo] ?? []).forEach((f) => f({ type: tipo, detail: 0, relatedTarget: null, ...e }));
  return { link, botao, campo, fora, aside, timers, evento, enviar, intl, ctx, attrs, estilos, despachos, storage, intervalos, location, get ui() { return estado.ui; }, containers, painel, painelScrollTo, body, apertar, chat, escutasDoc };
}
function rodar(codigo: string, n: ReturnType<typeof navegador>) {
  vm.runInNewContext(codigo, n.ctx);
}
const JS = modoWhatsappJs({ [CHAVE]: '4,9' });
const passar = (n: ReturnType<typeof navegador>) => n.intervalos.forEach((f) => f());

test('conta da lista: liga (atributo no <html> + um <style>); conta fora da lista e página sem conta: nada', () => {
  const dentro = navegador({ path: '/app/accounts/9/conversations/1' });
  rodar(JS, dentro);
  assert.equal(dentro.attrs.get('data-dd-wa'), '1');
  assert.equal(dentro.estilos.length, 1);
  assert.equal(dentro.estilos[0]!.textContent, CSS_MODO_WHATSAPP);

  const fora = navegador({ path: '/app/accounts/5/conversations/1' }); // 5 não está em «4,9» (nem 49/94: o id é comparado inteiro)
  rodar(JS, fora);
  assert.equal(fora.attrs.has('data-dd-wa'), false);
  assert.equal(fora.estilos.length, 0, 'nem o <style> entra em conta fora da lista');

  const semConta = navegador({ path: '/funil/tarefas' });
  rodar(JS, semConta);
  assert.equal(semConta.attrs.has('data-dd-wa'), false);

  const parecida = navegador({ path: '/app/accounts/49/dashboard' });
  rodar(JS, parecida);
  assert.equal(parecida.attrs.has('data-dd-wa'), false, '49 não é 4');
});

test('trocar de conta na mesma aba liga e desliga (a checagem roda a cada segundo)', () => {
  const n = navegador({ path: '/app/accounts/4/dashboard' });
  rodar(JS, n);
  assert.equal(n.attrs.get('data-dd-wa'), '1');
  n.location.pathname = '/app/accounts/5/dashboard';
  passar(n);
  assert.equal(n.attrs.has('data-dd-wa'), false, 'saiu da lista: volta ao Chatwoot de sempre');
  n.location.pathname = '/app/accounts/9/dashboard';
  passar(n);
  assert.equal(n.attrs.get('data-dd-wa'), '1');
});

test('?modo=padrao sai do modo neste navegador (e fica guardado); ?modo=whatsapp volta', () => {
  const n = navegador({ path: '/app/accounts/4/dashboard', search: '?modo=padrao' });
  rodar(JS, n);
  assert.equal(n.attrs.has('data-dd-wa'), false);
  assert.equal(n.storage['dd:modo-whatsapp'], 'off');
  n.location.search = '';
  passar(n);
  assert.equal(n.attrs.has('data-dd-wa'), false, 'continua fora na tela seguinte');
  n.location.search = '?x=1&modo=whatsapp';
  passar(n);
  assert.equal(n.attrs.get('data-dd-wa'), '1');
  assert.equal(n.storage['dd:modo-whatsapp'], undefined);
  // quem já tinha saído antes continua fora
  const antes = navegador({ path: '/app/accounts/4/dashboard', storage: { 'dd:modo-whatsapp': 'off' } });
  rodar(JS, antes);
  assert.equal(antes.attrs.has('data-dd-wa'), false);
});

test('a gaveta do contato começa FECHADA: se o Chatwoot lembrava «aberta», fecha UMA vez pela ação dele; depois respeita a pessoa', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/1', abertaNoChatwoot: true });
  rodar(JS, n);
  // JSON: os objetos nascem dentro do vm (outro «realm»), o deepStrictEqual os acharia diferentes
  assert.equal(JSON.stringify(n.despachos), JSON.stringify([{ acao: 'updateUISettings', dados: { uiSettings: { is_contact_sidebar_open: false } } }]));
  // a pessoa abre pelo ícone: as próximas passadas NÃO fecham de novo
  n.ui.is_contact_sidebar_open = true;
  passar(n);
  passar(n);
  assert.equal(n.despachos.length, 1);
  assert.equal(n.ui.is_contact_sidebar_open, true);
});

test('gaveta já fechada: não grava nada; Chatwoot sem estado: não faz nada e não quebra; conta fora da lista: nunca mexe', () => {
  const fechada = navegador({ path: '/app/accounts/4/dashboard', abertaNoChatwoot: false });
  rodar(JS, fechada);
  assert.equal(fechada.despachos.length, 0);

  const semEstado = navegador({ path: '/app/accounts/4/dashboard', semStore: true });
  assert.doesNotThrow(() => rodar(JS, semEstado));
  assert.equal(semEstado.attrs.get('data-dd-wa'), '1', 'o visual entra mesmo sem o estado');
  assert.equal(semEstado.despachos.length, 0);

  const fora = navegador({ path: '/app/accounts/5/dashboard', abertaNoChatwoot: true });
  rodar(JS, fora);
  assert.equal(fora.despachos.length, 0, 'conta fora da lista: a gaveta fica como o Chatwoot lembrava');
});

test('só roda na janela de cima (não dentro de iframe) e só uma vez por página', () => {
  const iframe = navegador({ path: '/app/accounts/4/dashboard', top: false });
  rodar(JS, iframe);
  assert.equal(iframe.attrs.has('data-dd-wa'), false);
  assert.equal(iframe.intervalos.length, 0);
  assert.equal(Object.keys(iframe.escutasDoc).length, 0, 'nem escuta de teclado dentro de iframe');
  const n = navegador({ path: '/app/accounts/4/dashboard' });
  rodar(JS, n);
  rodar(JS, n);
  assert.equal(n.intervalos.length, 1, 'a segunda execução na mesma página não duplica a checagem');
  assert.equal(n.escutasDoc.keydown?.length, 1);
});

// ── separador por dia e hora HH:MM ──────────────────────────────────────────────────────────────────────────────────────────────
const meioDia = (diasAtras: number) => { const d = new Date(); d.setDate(d.getDate() - diasAtras); d.setHours(12, 5, 0, 0); return Math.floor(d.getTime() / 1000); };

test('separador por dia: só a 1ª mensagem de cada dia ganha o rótulo (Hoje/Ontem/dia da semana/data) e a hora vira HH:MM', () => {
  const mensagens: Msg[] = [
    { id: 1, created_at: meioDia(12), message_type: 0 },
    { id: 2, created_at: meioDia(12) + 60, message_type: 1 },
    { id: 3, created_at: meioDia(1), message_type: 0 },
    { id: 4, created_at: meioDia(0), message_type: 0 },
    { id: 5, created_at: meioDia(0) + 120, message_type: 1 },
  ];
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens });
  rodar(JS, n);
  const rot = n.containers.map((c) => c.getAttribute('data-dd-dia'));
  assert.equal(rot[1], null, 'a 2ª do mesmo dia não repete o rótulo');
  assert.equal(rot[4], null);
  assert.equal(rot[2], 'Ontem');
  assert.equal(rot[3], 'Hoje');
  assert.match(String(rot[0]), /^\d{2}\/\d{2}\/\d{4}$/, 'mais de uma semana: data completa');
  assert.match(String((n.containers[0]!.props['time'] as No).getAttribute('data-dd-hora')), /^\d{2}:\d{2}$/);
  // uma mensagem nova no fim do dia não ganha rótulo; sem o modo, as marcas saem
  n.location.pathname = '/app/accounts/5/conversations/3';
  passar(n);
  assert.equal(n.containers.some((c) => c.hasAttribute('data-dd-dia')), false, 'fora do modo: sem marca nenhuma');
  assert.equal((n.containers[0]!.props['time'] as No).hasAttribute('data-dd-hora'), false);
});

test('mensagem que o estado não conhece é ignorada (não quebra nem inventa rótulo); sem conversa selecionada: nada', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [{ id: 1, created_at: meioDia(0), message_type: 0 }] });
  n.containers[0]!.setAttribute('data-message-id', '999');
  assert.doesNotThrow(() => rodar(JS, n));
  assert.equal(n.containers[0]!.hasAttribute('data-dd-dia'), false);
  const sem = navegador({ path: '/app/accounts/4/dashboard' });
  assert.doesNotThrow(() => rodar(JS, sem));
});

// ── botão «ir para o fim» ───────────────────────────────────────────────────────────────────────────────────────────────────
test('«ir para o fim»: um botão no <body>; some perto do fim, aparece longe; conta só as mensagens RECEBIDAS depois que a pessoa saiu do fim; o clique rola até o fim', () => {
  const mensagens: Msg[] = [{ id: 1, created_at: meioDia(0), message_type: 0 }, { id: 2, created_at: meioDia(0), message_type: 1 }];
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens, painel: { scrollHeight: 2000, scrollTop: 1400, clientHeight: 500 } });
  rodar(JS, n);
  const botao = n.body.filhos[0]!;
  assert.equal(botao.getAttribute('data-dd-wa-fim'), '1');
  assert.equal(botao.getAttribute('aria-label'), 'Ir para o fim da conversa');
  assert.equal(botao.hidden, true, 'perto do fim (100 px): escondido');
  // a pessoa sobe e chegam 2 recebidas e 1 enviada
  n.painel!.scrollTop = 200;
  n.chat.messages.push({ id: 3, created_at: meioDia(0), message_type: 0 }, { id: 4, created_at: meioDia(0), message_type: 1 }, { id: 5, created_at: meioDia(0), message_type: 0 });
  passar(n);
  assert.equal(botao.hidden, false);
  assert.equal(botao.firstChild!.textContent, '2', 'só as recebidas contam');
  assert.equal(botao.style.left, '844px');
  botao.click();
  assert.deepEqual(n.painelScrollTo, [2000]);
  // chegou ao fim: contador zera e o botão some
  n.painel!.scrollTop = 1500;
  passar(n);
  assert.equal(botao.hidden, true);
  assert.equal(botao.firstChild!.textContent, '');
  assert.equal(n.body.filhos.length, 1, 'um só botão, nunca duplica');
});

// ── layout EXPANDIDO da lista e rótulo do botão de enviar ───────────────────────────────────────────────────────────────────────
test('layout expandido da lista (preferência do usuário): o JS só LÊ e marca o <html>; ao voltar para condensado a marca sai; sem gravar nada', () => {
  const exp = navegador({ path: '/app/accounts/4/conversations', layout: 'expanded' });
  rodar(JS, exp);
  assert.equal(exp.attrs.get('data-dd-wa-exp'), '1');
  exp.ui.conversation_display_type = 'condensed';
  passar(exp);
  assert.equal(exp.attrs.has('data-dd-wa-exp'), false);
  exp.ui.conversation_display_type = 'expanded';
  passar(exp);
  assert.equal(exp.attrs.get('data-dd-wa-exp'), '1');
  exp.location.pathname = '/app/accounts/5/conversations';
  passar(exp);
  assert.equal(exp.attrs.has('data-dd-wa-exp'), false, 'fora do modo não sobra marca');
  assert.equal(exp.despachos.length, 0, 'não troca a preferência do usuário');
  const semPref = navegador({ path: '/app/accounts/4/conversations' });
  rodar(JS, semPref);
  assert.equal(semPref.attrs.has('data-dd-wa-exp'), false, 'sem a preferência o padrão do Chatwoot é condensado');
});

test('CSS do layout expandido: largura da lista e linhas de 2 linhas só valem SEM a marca de expandido; o estado vazio não ganha cabeçalho de 64 px', () => {
  const linhas = CSS_MODO_WHATSAPP.split('\n').filter(Boolean);
  const largura = linhas.filter((l) => /\.conversations-list-wrap\{width:/.test(l));
  assert.ok(largura.length >= 2);
  for (const l of largura) assert.ok(l.startsWith('html[data-dd-wa]:not([data-dd-wa-exp])'), `largura da lista sem o portão: ${l}`);
  const linha = linhas.filter((l) => l.includes('.conversations-list .conversation'));
  assert.ok(linha.length > 10);
  for (const l of linha) assert.ok(l.startsWith('html[data-dd-wa]:not([data-dd-wa-exp])'), `regra de linha sem o portão: ${l}`);
  const cab = linhas.filter((l) => l.includes('.conversation-details-wrap>div:first-child'));
  assert.ok(cab.length > 3);
  for (const l of cab) assert.ok(l.includes('>div:first-child:not(:last-child)'), `cabeçalho sem excluir o estado vazio: ${l}`);
});

test('rótulo do botão de enviar: «(CTRL + ↵)» vira «(↵)» só em computador; no celular fica o do Chatwoot; fora do modo some', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3', botaoEnviar: 'Enviar (CTRL + ↵)' });
  rodar(JS, n);
  assert.equal(n.enviar!.getAttribute('data-dd-enviar'), 'Enviar (↵)');
  const nota = navegador({ path: '/app/accounts/4/conversations/3', botaoEnviar: 'Adicionar nota (⌘ + ↵)' });
  rodar(JS, nota);
  assert.equal(nota.enviar!.getAttribute('data-dd-enviar'), 'Adicionar nota (↵)');
  const sem = navegador({ path: '/app/accounts/4/conversations/3', botaoEnviar: 'Enviar' });
  rodar(JS, sem);
  assert.equal(sem.enviar!.hasAttribute('data-dd-enviar'), false, 'rótulo sem atalho: não mexe');
  const cel = navegador({ path: '/app/accounts/4/conversations/3', botaoEnviar: 'Enviar (CTRL + ↵)', larguraTela: 360 });
  rodar(JS, cel);
  assert.equal(cel.enviar!.hasAttribute('data-dd-enviar'), false, 'celular: o Enter não envia, o rótulo continua verdadeiro');
  n.location.pathname = '/app/accounts/5/conversations/3';
  passar(n);
  assert.equal(n.enviar!.hasAttribute('data-dd-enviar'), false);
});

// ── atalhos ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
function editor(opts: { semCaixa?: boolean; desabilitado?: boolean; semBotao?: boolean } = {}) {
  const enviar = new No('button'); enviar.disabled = opts.desabilitado ?? false;
  const caixa = new No('div', opts.semBotao ? {} : { 'button[type="submit"]': enviar });
  const pm = { closest: (sel: string) => (sel === '.ProseMirror' ? pm : sel === '.reply-box' ? (opts.semCaixa ? null : caixa) : null) };
  return { alvo: pm, enviar };
}

test('Enter no editor da resposta clica o botão «Enviar» do Chatwoot (e só ele); Shift+Enter, Ctrl+Enter e celular NÃO mexem; editor vazio não envia', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3' });
  rodar(JS, n);
  const e = editor();
  const r = n.apertar({ key: 'Enter', target: e.alvo });
  assert.equal(e.enviar.clicks, 1);
  assert.ok(r.prevenido && r.parou, 'o Enter não vira quebra de linha nem dispara a tecla do Chatwoot');
  for (const mod of [{ shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { isComposing: true }]) {
    const r2 = n.apertar({ key: 'Enter', target: e.alvo, ...mod });
    assert.equal(r2.prevenido, false, `com ${JSON.stringify(mod)} o Enter é do Chatwoot`);
  }
  assert.equal(e.enviar.clicks, 1);
  // foco fora do editor da resposta (busca, nota em outro campo): nada
  const fora = editor({ semCaixa: true });
  assert.equal(n.apertar({ key: 'Enter', target: fora.alvo }).prevenido, false);
  assert.equal(n.apertar({ key: 'Enter', target: { closest: () => null } }).prevenido, false);
  // editor vazio: o botão está desabilitado, nada é enviado, e o Enter também não quebra linha
  const vazio = editor({ desabilitado: true });
  const rv = n.apertar({ key: 'Enter', target: vazio.alvo });
  assert.equal(vazio.enviar.clicks, 0);
  assert.equal(rv.prevenido, true);
});

test('Enter: celular (< 768 px) e lista de respostas prontas/menções aberta usam o Enter do Chatwoot; conta fora da lista nunca', () => {
  const celular = navegador({ path: '/app/accounts/4/conversations/3', larguraTela: 360 });
  rodar(JS, celular);
  const e1 = editor();
  assert.equal(celular.apertar({ key: 'Enter', target: e1.alvo }).prevenido, false);
  assert.equal(e1.enviar.clicks, 0);

  const lista = navegador({ path: '/app/accounts/4/conversations/3', listaAberta: true });
  rodar(JS, lista);
  const e2 = editor();
  assert.equal(lista.apertar({ key: 'Enter', target: e2.alvo }).prevenido, false);
  assert.equal(e2.enviar.clicks, 0);

  const fora = navegador({ path: '/app/accounts/5/conversations/3' });
  rodar(JS, fora);
  const e3 = editor();
  assert.equal(fora.apertar({ key: 'Enter', target: e3.alvo }).prevenido, false);
  assert.equal(e3.enviar.clicks, 0);
});

test('Esc fecha a gaveta (se aberta); Ctrl+Alt+P abre e fecha; nada disso grava mais que a gaveta', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3' });
  rodar(JS, n);
  assert.equal(n.despachos.length, 0);
  n.apertar({ key: 'Escape' });
  assert.equal(n.despachos.length, 0, 'gaveta já fechada: o Esc não grava');
  const r = n.apertar({ key: 'p', code: 'KeyP', ctrlKey: true, altKey: true });
  assert.ok(r.prevenido);
  assert.equal(n.ui.is_contact_sidebar_open, true);
  n.apertar({ key: 'Escape' });
  assert.equal(n.ui.is_contact_sidebar_open, false);
  n.apertar({ key: 'P', ctrlKey: true, altKey: true });
  n.apertar({ key: 'P', ctrlKey: true, altKey: true });
  assert.equal(n.ui.is_contact_sidebar_open, false);
  assert.deepEqual(n.despachos.map((d) => d.acao), ['updateUISettings', 'updateUISettings', 'updateUISettings', 'updateUISettings']);
  assert.equal(n.apertar({ key: 'p', ctrlKey: true }).prevenido, false, 'Ctrl+P sozinho (imprimir) não é nosso');
  const fora = navegador({ path: '/app/accounts/5/conversations/3' });
  rodar(JS, fora);
  fora.apertar({ key: 'p', code: 'KeyP', ctrlKey: true, altKey: true });
  assert.equal(fora.despachos.length, 0);
});

test('só LÊ o Chatwoot: sem requisição nem HTML injetado; as únicas escutas são teclado e rolagem; a única escrita é a gaveta (objeto COMPLETO); o Enter só clica o botão dele', () => {
  assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon|WebSocket|innerHTML|eval\(|document\.write|\.value\s*=|insertText|execCommand/.test(JS));
  const escutas = [...JS.matchAll(/document\.addEventListener\('(\w+)'/g)].map((m) => m[1]);
  assert.deepEqual(escutas, ['keydown', 'click', 'mouseover', 'mouseout', 'scroll']);
  const escritas = JS.match(/\.dispatch\([^;]*;/g) ?? [];
  assert.equal(escritas.length, 1, 'um só ponto de escrita no código');
  assert.ok(escritas[0]!.includes("'updateUISettings'") && escritas[0]!.includes('Object.assign({}, ui, { is_contact_sidebar_open: aberta })'), 'vai o objeto completo, só com a chave da gaveta mudada');
  assert.ok(JS.includes('enviar.click()'), 'o envio é o clique no botão do Chatwoot');
});

// ── preferências da pessoa: o servidor do Chatwoot TROCA o ui_settings inteiro ──────────────────────────────────────────────────
const PREFS = { editor_message_key: 'enter', conversation_display_type: 'expanded', conversations_filter_by: { status: 'open' }, signature: 'Att.', collapsed_groups: ['a', 'b'], is_copilot_panel_open: false };

test('PREFERÊNCIAS sobrevivem: fechar a gaveta, Esc e Ctrl+Alt+P mandam o objeto COMPLETO (a store de mentira troca tudo, como o servidor)', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3', abertaNoChatwoot: true, uiExtra: PREFS });
  rodar(JS, n);
  // 1) o fechamento inicial
  assert.equal(n.despachos.length, 1);
  assert.equal(JSON.stringify(n.ui), JSON.stringify({ is_contact_sidebar_open: false, ...PREFS, conversation_display_type: 'expanded' }));
  for (const k of Object.keys(PREFS)) assert.equal(JSON.stringify(n.ui[k]), JSON.stringify((PREFS as Record<string, unknown>)[k]), `perdeu ${k}`);
  // 2) Ctrl+Alt+P abre, Esc fecha, Ctrl+Alt+P de novo abre
  n.apertar({ key: 'p', code: 'KeyP', ctrlKey: true, altKey: true });
  assert.equal(n.ui.is_contact_sidebar_open, true);
  n.apertar({ key: 'Escape' });
  assert.equal(n.ui.is_contact_sidebar_open, false);
  n.apertar({ key: 'p', code: 'KeyP', ctrlKey: true, altKey: true });
  assert.equal(n.despachos.length, 4);
  for (const k of Object.keys(PREFS)) assert.equal(JSON.stringify(n.ui[k]), JSON.stringify((PREFS as Record<string, unknown>)[k]), `perdeu ${k} depois dos atalhos`);
  // cada despacho carrega TODAS as chaves da pessoa
  for (const d of n.despachos) { const u = (d.dados as { uiSettings: Record<string, unknown> }).uiSettings; for (const k of Object.keys(PREFS)) assert.ok(k in u, `despacho sem ${k}`); }
});

test('espera as preferências CARREGAREM de verdade: com o getter devolvendo {} (usuário ainda não veio) não grava nada, nem fecha a gaveta, nem atende o atalho', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3', semUi: true, semUsuario: true });
  rodar(JS, n);
  passar(n);
  n.apertar({ key: 'p', code: 'KeyP', ctrlKey: true, altKey: true });
  n.apertar({ key: 'Escape' });
  assert.equal(n.despachos.length, 0, 'gravar {} + a chave apagaria as preferências da pessoa');
  // o Chatwoot terminou de carregar: agora a gaveta que ele lembrava aberta é fechada UMA vez, sem perder as outras chaves
  Object.assign(n.ui, { ...PREFS, is_contact_sidebar_open: true });
  passar(n);
  passar(n);
  assert.equal(n.despachos.length, 1);
  assert.equal(n.ui.is_contact_sidebar_open, false);
  assert.equal(n.ui.editor_message_key, 'enter');
  assert.equal(n.ui.signature, 'Att.');
});

test('usuário carregado com preferências realmente vazias ({}): o fechamento não grava (nada a fechar); Ctrl+Alt+P grava só a chave da gaveta', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3', semUi: true });
  rodar(JS, n);
  assert.equal(n.despachos.length, 0);
  n.apertar({ key: 'p', code: 'KeyP', ctrlKey: true, altKey: true });
  assert.equal(JSON.stringify(n.ui), JSON.stringify({ is_contact_sidebar_open: true }));
});

// ── Enter envia (OK do João): proteções ──────────────────────────────────────────────────────────────────────────────────────────
test('Enter envia com o modo ligado na conta: clica o botão do Chatwoot e o rótulo vira «Enviar (↵)»; a preferência Enter/Ctrl+Enter do perfil NÃO é tocada', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3', botaoEnviar: 'Enviar (CTRL + ↵)', uiExtra: { editor_message_key: 'cmd_enter' } });
  rodar(JS, n);
  const e = editor();
  assert.equal(n.apertar({ key: 'Enter', target: e.alvo }).prevenido, true);
  assert.equal(e.enviar.clicks, 1);
  assert.equal(n.enviar!.getAttribute('data-dd-enviar'), 'Enviar (↵)');
  assert.equal(n.despachos.length, 0, 'nenhuma gravação de preferência');
  assert.equal(n.ui.editor_message_key, 'cmd_enter');
});

test('IME: durante a composição (isComposing ou keyCode 229) o Enter NÃO envia nem é engolido', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3' });
  rodar(JS, n);
  const e = editor();
  const a = n.apertar({ key: 'Enter', target: e.alvo, isComposing: true });
  const b = n.apertar({ key: 'Process', keyCode: 229, target: e.alvo });
  const c = n.apertar({ key: 'Enter', keyCode: 229, target: e.alvo });
  for (const r of [a, b, c]) { assert.equal(r.prevenido, false); assert.equal(r.parou, false); }
  assert.equal(e.enviar.clicks, 0);
});

test('nota privada também envia com Enter, pelo MESMO botão do Chatwoot (que decide se vai como nota); nunca um segundo caminho de envio', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3', botaoEnviar: 'Adicionar nota (CTRL + ↵)' });
  rodar(JS, n);
  const e = editor();
  n.apertar({ key: 'Enter', target: e.alvo });
  assert.equal(e.enviar.clicks, 1);
  assert.equal(n.enviar!.getAttribute('data-dd-enviar'), 'Adicionar nota (↵)');
  assert.ok(!/\/api\/|\.send\(|submit\(\)|requestSubmit|dispatchEvent|new KeyboardEvent/.test(JS), 'só o clique no botão; nenhum envio próprio nem tecla sintética');
});

test('foco no campo de busca da lista aberta (respostas prontas, menção, variável) ou em botão (emoji): o Enter não é do modo', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3' });
  rodar(JS, n);
  const e = editor();
  const campoDaLista = { closest: (sel: string) => (sel === '.ProseMirror' ? null : null) }; // <input> do popup: fora do editor
  const botaoEmoji = { closest: () => null };
  assert.equal(n.apertar({ key: 'Enter', target: campoDaLista }).prevenido, false);
  assert.equal(n.apertar({ key: 'Enter', target: botaoEmoji }).prevenido, false);
  assert.equal(e.enviar.clicks, 0);
});

test('lista aberta (respostas prontas, menção, emoji): o Enter é dela, mesmo com a opção do Enter ligada; lista escondida não bloqueia', () => {
  const aberta = navegador({ path: '/app/accounts/4/conversations/3', listaAberta: true });
  rodar(JS, aberta);
  const e1 = editor();
  assert.equal(aberta.apertar({ key: 'Enter', target: e1.alvo }).prevenido, false);
  assert.equal(e1.enviar.clicks, 0);
  const fechada = navegador({ path: '/app/accounts/4/conversations/3' });
  rodar(JS, fechada);
  const e2 = editor();
  assert.equal(fechada.apertar({ key: 'Enter', target: e2.alvo }).prevenido, true);
  assert.equal(e2.enviar.clicks, 1);
});

test('Copiloto aberto (sem botão «Enviar» type=submit): o Enter NÃO é engolido nem prevenido, segue para o Chatwoot; falha aberto', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3' });
  rodar(JS, n);
  const e = editor({ semBotao: true });
  const r = n.apertar({ key: 'Enter', target: e.alvo });
  assert.equal(r.prevenido, false, 'sem botão não há o que clicar: o Enter fica com quem o trata');
  assert.equal(r.parou, false);
  assert.equal(e.enviar.clicks, 0);
  // com botão desabilitado (campo vazio) o Enter segue sendo contido, como antes
  const v = editor({ desabilitado: true });
  assert.equal(n.apertar({ key: 'Enter', target: v.alvo }).prevenido, true);
  assert.equal(v.enviar.clicks, 0);
});

test('Esc: só fecha a gaveta se não houver outra coisa aberta por cima (lista, menu, janela); a gaveta sozinha fecha', () => {
  const com = navegador({ path: '/app/accounts/4/conversations/3', janelaAberta: true });
  rodar(JS, com);
  com.ui.is_contact_sidebar_open = true; // a gaveta está aberta de verdade
  com.apertar({ key: 'Escape' });
  assert.equal(com.despachos.length, 0, 'janela aberta: o Esc é dela');
  assert.equal(com.ui.is_contact_sidebar_open, true);
  const sem = navegador({ path: '/app/accounts/4/conversations/3' });
  rodar(JS, sem);
  sem.apertar({ key: 'p', code: 'KeyP', ctrlKey: true, altKey: true });
  assert.equal(sem.ui.is_contact_sidebar_open, true);
  sem.apertar({ key: 'Escape' });
  assert.equal(sem.ui.is_contact_sidebar_open, false);
});

test('conta fora da lista (ou ?modo=padrao): a gaveta nunca grava preferência, nem pela passada, nem por Esc, nem por Ctrl+Alt+P', () => {
  const fora = navegador({ path: '/app/accounts/5/conversations/3', abertaNoChatwoot: true });
  rodar(JS, fora);
  fora.intervalos.forEach((f) => f());
  fora.apertar({ key: 'Escape' });
  fora.apertar({ key: 'p', code: 'KeyP', ctrlKey: true, altKey: true });
  assert.equal(fora.despachos.length, 0);
  assert.equal(fora.ui.is_contact_sidebar_open, true, 'a preferência da pessoa ficou como estava');
  const saiu = navegador({ path: '/app/accounts/4/conversations/3', abertaNoChatwoot: true, storage: { 'dd:modo-whatsapp': 'off' } });
  rodar(JS, saiu);
  saiu.intervalos.forEach((f) => f());
  saiu.apertar({ key: 'Escape' });
  assert.equal(saiu.despachos.length, 0);
});

test('selo «Sofia atendendo»: a regra da linha de 72 px não o apaga (fundo roxo, faixa de 5 px e etiqueta na faixa de cima) e a de passar o mouse não zera o fundo', () => {
  const selo = seloSofiaJs();
  assert.ok(selo.includes('#7C3AED') && selo.includes('rgba(124,58,237,.10)'), 'as cores do selo são as que repetimos aqui');
  const regras = CSS_MODO_WHATSAPP.split('\n');
  const das = (frag: string) => regras.filter((l) => l.includes('[data-dd-sofia]') && l.includes(frag));
  assert.equal(das('background-image:linear-gradient(rgba(124,58,237,.10)').length, 1, 'fundo roxo leve refeito');
  assert.equal(das('box-shadow:inset 5px 0 0 #7C3AED').length, 1, 'faixa lateral refeita');
  assert.equal(das('::after{top:0;left:76px}').length, 1, 'etiqueta na linha de 72 px: topo, alinhada ao nome (a 76 px)');
  assert.equal(das('>div:nth-child(2){justify-content:flex-end').length, 1, 'o texto da linha desce para não ficar por baixo da etiqueta');
  // todas começam pela mesma especificidade da linha (ou maior): ganham da regra `background:transparent` / `padding:0`
  for (const l of [...das('background-image'), ...das('::after')]) assert.ok(l.startsWith('html[data-dd-wa]:not([data-dd-wa-exp]) .conversations-list .conversation[data-dd-sofia]'), l.slice(0, 100));
  assert.ok(CSS_MODO_WHATSAPP.includes('>div:nth-child(2)>div.absolute~div{display:none}'), 'a linha de etiquetas não estoura as 72 px (some da vista, fica no DOM para o selo)');
  // o hover/ativo troca só a COR de fundo (o atalho `background` zeraria o fundo roxo)
  const hover = regras.find((l) => l.includes(':hover') && l.includes('.conversations-list .conversation'));
  assert.ok(hover && hover.includes('background-color:var(--dd-wa-hover)!important') && !/[{;]background:/.test(hover), hover);
});

// ── custo: formatadores em cache e nada refeito sem mudança ─────────────────────────────────────────────────────────────────────
test('custo por segundo: os formatadores Intl são criados UMA vez (não por mensagem, não por passada) e sem mudança nada é refeito', () => {
  const mensagens: Msg[] = Array.from({ length: 300 }, (_, i) => ({ id: i + 1, created_at: meioDia(i % 9) + i, message_type: i % 2 }));
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens });
  rodar(JS, n);
  const aposPrimeira = n.intl.n;
  assert.ok(aposPrimeira > 0 && aposPrimeira <= 4, `formatadores criados: ${aposPrimeira}`);
  for (let i = 0; i < 20; i++) passar(n);
  assert.equal(n.intl.n, aposPrimeira, '20 passadas depois: nenhum formatador novo');
  // uma mensagem nova entra: só reprocessa, sem formatador novo
  n.chat.messages.push({ id: 301, created_at: meioDia(0) + 999, message_type: 0 });
  const c = new No('div'); c.setAttribute('data-message-id', '301'); c.props['time'] = new No('time'); n.containers.push(c);
  passar(n);
  assert.equal(n.intl.n, aposPrimeira);
  assert.match(String((c.props['time'] as No).getAttribute('data-dd-hora')), /^\d{2}:\d{2}$/);
});
