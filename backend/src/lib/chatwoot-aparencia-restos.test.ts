// Restos do sistema antigo (21/12/2026): um par «Arquivar/Desarquivar», frases do histórico em português, etiquetas técnicas fora, jargão do ☰ e do ⋮ e a busca com o nome do paciente.
// Funções puras, CSS escopado e a cola num DOM de mentira (cada seletor devolve o que o teste põe nele).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { CSS_RESTOS, LOGICA_RESTOS_JS, GLUE_RESTOS_JS, logicaRestosJs } = await import('./chatwoot-aparencia-restos.js');
const { modoWhatsappJs } = await import('./chatwoot-modo-whatsapp.js');

type LRX = { iniciais(n: unknown): string; etiquetaDeEtapa(s: unknown): boolean; textoDaAba(t: unknown): string; fraseDoSistema(t: unknown): string; etiquetaOculta(s: unknown): boolean; etiquetaDoEndereco(h: unknown): string; tituloDoMenu(t: unknown): string; textoDoMenuPontos(t: unknown): string; textoDoArquivar(t: unknown): string };
const L = new Function(LOGICA_RESTOS_JS)() as LRX;

test('RESTOS frases: as frases do Chatwoot COPIADAS DA PRODUÇÃO (atividades das conversas de teste do CRM, lidas em 21/12) viram português de gente, com o par «arquivou / desarquivou»; «Atribuído a X por Política Padrão» perde o «por…» (por uma pessoa fica)', () => {
  const casos: Array<[string, string]> = [
    ['Conversa foi marcada como resolvida por Atendente Treinamento', 'Atendente Treinamento arquivou a conversa'],
    ['Conversa foi reaberta por Atendente Treinamento', 'Atendente Treinamento desarquivou a conversa'],
    ['Conversa foi marcada como resolvida por Sofia', 'Sofia arquivou a conversa'],
    ['A conversa foi marcada como resolvida pelo sistema por ter 3 dias de inatividade', 'Arquivada sozinha: 3 dias sem mensagem'],
    ['A conversa foi marcada como resolvida pelo sistema por ter 1 dia de inatividade', 'Arquivada sozinha: 1 dia sem mensagem'],
    ['O sistema reabriu a conversa devido a uma nova mensagem recebida.', 'Desarquivada sozinha: o paciente escreveu de novo'],
    ['Atendente Treinamento atribuiu a si mesmo essa conversa', 'Atendente Treinamento assumiu a conversa'],
    ['Sistema de Automação definiu a prioridade para urgent', 'A automação definiu a prioridade como urgente'],
    ['Sistema de Automação definiu a prioridade para high', 'A automação definiu a prioridade como alta'],
    ['Sistema de Automação definiu a prioridade para medium', 'A automação definiu a prioridade como média'],
    ['Sistema de Automação definiu a prioridade para low', 'A automação definiu a prioridade como baixa'],
    ['Sistema de Automação removeu a prioridade', 'A automação tirou a prioridade'],
    ['Sistema de Automação adicionou remarcar', 'A automação adicionou remarcar'],
    ['Sistema de Automação adicionou conferir-pagamento', 'A automação adicionou conferir-pagamento'],
    ['Sofia adicionou pagou-antecipado, quente', 'Sofia adicionou pagou-antecipado, quente'],
    ['Sofia removeu esperando-humano, ficou-de-ver-depois', 'Sofia removeu esperando-humano, ficou-de-ver-depois'],
    ['Atribuído a Atendente Treinamento por Política Padrão', 'Atribuído a Atendente Treinamento'],
    ['Atribuído a Atendente Treinamento por Politica Padrão', 'Atribuído a Atendente Treinamento'],
    ['Atribuído a Maria Souza por Política Padrão.', 'Atribuído a Maria Souza'],
    ['Atribuído a Ana por Suzanne', 'Atribuído a Ana por Suzanne'],
  ];
  for (const [de, para] of casos) assert.equal(L.fraseDoSistema(de), para, de);
  assert.equal(L.fraseDoSistema('Atribuído a Maria Souza por Atendente Treinamento'), 'Atribuído a Maria Souza por Atendente Treinamento', 'atribuição por outra pessoa: já em português, não é mexida');
  assert.ok(!casos.some(([, para]) => /\b(urgent|high|medium|low|resolvida|reaberta|reabriu)\b/.test(para)), 'nenhuma frase pronta sobra em inglês nem com os verbos antigos');
  assert.equal(L.fraseDoSistema('  Conversa foi reaberta por Ana  '), 'Ana desarquivou a conversa', 'espaço nas pontas não atrapalha');
  assert.equal(L.fraseDoSistema('Oi, tudo bem?'), 'Oi, tudo bem?', 'texto que não é frase do sistema passa como está'); assert.equal(L.fraseDoSistema(null), ''); assert.equal(L.fraseDoSistema(''), '');
});

test('RESTOS etiquetas: «Resolvida auto», «Em espera» (etapa velha da Kommo) e as kommo-… ficam fora da vista; as outras não', () => {
  for (const s of ['resolvida-auto', 'Resolvida-Auto', ' resolvida-auto ', 'etapa-em-espera', 'kommo-parauapebas', 'kommo-acailandia']) assert.equal(L.etiquetaOculta(s), true, s);
  for (const s of ['etapa-agendado', 'esperando-humano', 'quente', 'remarcar', 'pagou-antecipado', 'resolvida', 'auto', 'meu-kommo-x', '', null, undefined]) assert.equal(L.etiquetaOculta(s), false, String(s));
  assert.equal(L.etiquetaDoEndereco('/app/accounts/1/label/resolvida-auto'), 'resolvida-auto'); assert.equal(L.etiquetaDoEndereco('/app/accounts/1/label/etapa-em-espera?x=1'), 'etapa-em-espera'); assert.equal(L.etiquetaDoEndereco('/app/accounts/1/inbox/5'), ''); assert.equal(L.etiquetaDoEndereco(null), '');
  assert.equal(L.etiquetaDoEndereco('/label/%E2%9C%93x'), '✓x', 'endereço codificado'); assert.equal(L.etiquetaDoEndereco('/label/%E0%A4%A'), '%E0%A4%A', 'endereço quebrado não estoura');
});

test('RESTOS menus: «Pastas» e «Canais» do ☰ e «Bloquear Contato» / «Enviar Transcrição» do ⋮ perdem o jargão; a janela «antes de resolver» fala em arquivar', () => {
  assert.equal(L.tituloDoMenu('Pastas'), 'Filtros salvos'); assert.equal(L.tituloDoMenu(' Canais '), 'Números'); assert.equal(L.tituloDoMenu('Etiquetas'), 'Etiquetas'); assert.equal(L.tituloDoMenu('WhatsApp'), 'WhatsApp'); assert.equal(L.tituloDoMenu('constructor'), 'constructor', 'nada herdado do Object');
  assert.equal(L.textoDoMenuPontos('Bloquear Contato'), 'Bloquear paciente'); assert.equal(L.textoDoMenuPontos('Desbloquear Contato'), 'Desbloquear paciente'); assert.equal(L.textoDoMenuPontos('Enviar Transcrição'), 'Enviar a conversa por e-mail'); assert.equal(L.textoDoMenuPontos('Resolver'), 'Resolver', 'o botão principal é do lote 3 (CSS)'); assert.equal(L.textoDoMenuPontos('toString'), 'toString');
  assert.equal(L.textoDoArquivar('Resolver conversa'), 'Arquivar conversa'); assert.equal(L.textoDoArquivar('Reabrir conversa'), 'Desarquivar conversa');
  assert.equal(L.textoDoArquivar('Por favor, preencha os seguintes atributos personalizados antes de resolver esta conversa'), 'Por favor, preencha os seguintes atributos personalizados antes de arquivar esta conversa'); assert.equal(L.textoDoArquivar('Outra coisa'), 'Outra coisa');
});

test('RESTOS CSS: escopado em html[data-dd-wap][data-dd-wa], sem barra invertida, sem imagem; a seta ao lado de «Arquivar» some (Adiar e Deixar pendente não existem no CRM) e a marca de «oculto» vence o display da ficha', () => {
  const P = 'html[data-dd-wap][data-dd-wa]';
  assert.ok(!CSS_RESTOS.includes('\\')); assert.ok(!/url\(|@import/.test(CSS_RESTOS));
  for (const l of CSS_RESTOS.split('\n').filter((x) => x && !x.startsWith('@') && x !== '}')) for (const s of l.slice(0, l.indexOf('{')).split(',')) assert.ok(s.trim().startsWith(P), `fora do escopo: ${s.slice(0, 90)}`);
  assert.match(CSS_RESTOS, /\.resolve-actions > div > button:nth-of-type\(2\)\{display:none!important\}/);
  assert.match(CSS_RESTOS, /\[data-dd-rx-oculto\]\[data-dd-rx-oculto\]\[data-dd-rx-oculto\]\{display:none!important\}/, 'a ficha fixa display:inline-flex!important nos chips: a marca repetida tem especificidade maior');
  assert.match(CSS_RESTOS, /:not\(:has\(ul\.conversation-panel\)\) \[data-dd-wa-reg-btn\]/, 'sem conversa aberta o 🕘 não fica solto na tela');
});

test('RESTOS JS: só tela. Nada de rede, HTML injetado, eval, escrita no Chatwoot, ouvinte novo ou timer; o modo chama a atualização e a limpeza', () => {
  const js = logicaRestosJs();
  assert.ok(!/XMLHttpRequest|sendBeacon|WebSocket|innerHTML|insertAdjacentHTML|eval\(|document\.write|fetch\(|axios|cwApi|dispatch\(|\.value\s*=|localStorage|addEventListener|setTimeout|setInterval/.test(js), 'construção proibida');
  assert.ok(!js.includes('`'), 'sem crase dentro do bloco');
  const modo = modoWhatsappJs({ CHATWOOT_MODO_WHATSAPP_CONTAS: '1' } as NodeJS.ProcessEnv, 'https://agente.exemplo');
  assert.ok(modo.includes('try { atualizarRestos(); } catch (e) {}') && modo.includes('limparRestos();') && modo.includes(GLUE_RESTOS_JS.slice(0, 80)) && modo.includes(CSS_RESTOS.slice(0, 60).replace(/"/g, '\\"')));
});

// ── a cola num DOM de mentira ──
class Folha { nodeType = 3; isConnected = true; constructor(public nodeValue: string, public parentElement: Elem) {} }
class Elem {
  attrs = new Map<string, string>(); filhos: Elem[] = []; textos: Folha[] = []; pai: Elem | null = null; isConnected = true; textContent = ''; selectors: Record<string, Elem | null> = {}; ancestrais: Record<string, Elem | null> = {};
  constructor(public tagName = 'DIV') {}
  getAttribute(n: string) { return this.attrs.has(n) ? this.attrs.get(n)! : null; } setAttribute(n: string, v: string) { this.attrs.set(n, String(v)); }
  removeAttribute(n: string) { this.attrs.delete(n); } hasAttribute(n: string) { return this.attrs.has(n); }
  get children() { return this.filhos; } get firstElementChild() { return this.filhos[0] ?? null; }
  querySelector(s: string) { return this.selectors[s] ?? null; } closest(s: string) { return this.ancestrais[s] ?? null; }
  todos: Elem[] = []; querySelectorAll(_s: string): Elem[] { return this.todos; }
  casa = new Set<string>(); matches(s: string) { return this.casa.has(s); } get parentElement() { return this.pai; }
  texto(t: string) { const f = new Folha(t, this); this.textos.push(f); this.textContent += t; return f; }
}
function cena(o: { url?: string; visual?: boolean; etapas?: boolean } = {}) {
  const lista: Record<string, Elem[]> = {}; let visual = o.visual !== false;
  const doc = {
    querySelectorAll: (s: string) => lista[s] ?? [],
    createTreeWalker: (raiz: Elem) => { const f = [...raiz.textos]; return { nextNode: () => f.shift() ?? null }; },
  };
  const ctx = vm.createContext({ document: doc, location: { pathname: o.url ?? '/app/accounts/1/conversations/2855' }, NodeFilter: { SHOW_TEXT: 4 }, visualWap: () => visual });
  vm.runInContext(logicaRestosJs(o.etapas === true), ctx);
  return { lista, ctx, passa: () => vm.runInContext('atualizarRestos()', ctx), desliga: () => { visual = false; } };
}
const com = (tag: string, ...textos: string[]) => { const e = new Elem(tag); for (const t of textos) e.texto(t); return e; };

test('RESTOS DOM: o histórico troca a frase na tela e DESFAZ ao voltar para «Atual»; o que já está em português e o «Atribuído a…» ficam como estão', () => {
  const c = cena();
  const a = com('DIV', 'Conversa foi marcada como resolvida por Atendente Treinamento'), b = com('DIV', 'Sistema de Automação definiu a prioridade para urgent'), d = com('DIV', 'Atribuído a Ana por Política Padrão');
  c.lista['[data-bubble-name="activity"]'] = [a, b, d]; c.passa();
  assert.equal(a.textos[0]!.nodeValue, 'Atendente Treinamento arquivou a conversa'); assert.equal(b.textos[0]!.nodeValue, 'A automação definiu a prioridade como urgente'); assert.equal(d.textos[0]!.nodeValue, 'Atribuído a Ana');
  c.passa(); c.passa(); assert.equal(a.textos[0]!.nodeValue, 'Atendente Treinamento arquivou a conversa', 'passar de novo não troca duas vezes');
  c.desliga(); c.passa(); assert.equal(a.textos[0]!.nodeValue, 'Conversa foi marcada como resolvida por Atendente Treinamento', 'voltou ao que era'); assert.equal(b.textos[0]!.nodeValue, 'Sistema de Automação definiu a prioridade para urgent');
});

test('RESTOS aba da caixa de resposta: «Mensagem Privada» (computador) vira «Nota interna» e volta ao que era; «Responder» fica; o celular não desenha mais um «Nota» por CSS', () => {
  assert.equal(L.textoDaAba('Mensagem Privada'), 'Nota interna'); assert.equal(L.textoDaAba(' mensagem privada '), 'Nota interna'); assert.equal(L.textoDaAba('Responder'), 'Responder'); assert.equal(L.textoDaAba('Nota interna'), 'Nota interna');
  const c = cena(); const priv = com('DIV', 'Mensagem Privada'), resp = com('DIV', 'Responder');
  c.lista['.reply-box > div:first-child > button'] = [resp, priv]; c.passa();
  assert.equal(priv.textos[0]!.nodeValue, 'Nota interna'); assert.equal(resp.textos[0]!.nodeValue, 'Responder');
  c.passa(); c.passa(); assert.equal(priv.textos[0]!.nodeValue, 'Nota interna', 'passar de novo não troca duas vezes');
  c.desliga(); c.passa(); assert.equal(priv.textos[0]!.nodeValue, 'Mensagem Privada', 'em «Atual» a aba é a do Chatwoot');
});

test('RESTOS DOM: nome com «$&», «$1» ou «$$» sai literal (o replace usa função) e volta ao que era', () => {
  const c = cena(); const a = com('DIV', 'Conversa foi reaberta por A$&B $1 $$'); c.lista['[data-bubble-name="activity"]'] = [a]; c.passa();
  assert.equal(a.textos[0]!.nodeValue, 'A$&B $1 $$ desarquivou a conversa'); c.desliga(); c.passa(); assert.equal(a.textos[0]!.nodeValue, 'Conversa foi reaberta por A$&B $1 $$');
});

test('RESTOS puras: etiquetas de etapa («etapa-…») e as iniciais da bolinha («L(» vira «LT»)', () => {
  assert.equal(L.etiquetaDeEtapa('etapa-agendado'), true); assert.equal(L.etiquetaDeEtapa('etapa-em-tratamento'), true); assert.equal(L.etiquetaDeEtapa('quente'), false); assert.equal(L.etiquetaDeEtapa('falta-etapa'), false); assert.equal(L.etiquetaDeEtapa(''), false); assert.equal(L.etiquetaDeEtapa(null), false);
  assert.equal(L.etiquetaDoEndereco('/app/accounts/1/contacts/labels/etapa-alta?page=1'), 'etapa-alta', 'o submenu de Contatos usa «labels/»');
  const casos: Array<[string, string]> = [['Léo (teste)', 'LT'], ['Léo (Teste)', 'LT'], ['🎬 Ana (teste)', 'AT'], ['Maria-Clara Souza', 'MS'], ['Teste privacidade 11/12 (#741)', 'TP'], ['João', 'J'], ['  ', ''], ['(((', ''], ['🎬', ''], ['11/12 #741', '17'], ['Ana - Lúcia', 'AL'], ['ábaco ímpar terceiro', 'ÁÍ'], ['', '']];
  for (const [nome, ini] of casos) assert.equal(L.iniciais(nome), ini, nome);
  assert.equal(L.iniciais(null), ''); assert.equal(L.iniciais(undefined), '');
});

test('RESTOS DOM (CHATWOOT_MENU_SEM_ETAPAS ligada, o padrão): o grupo «Etiquetas» do ☰ não repete as etapas: as linhas de etapa somem, as outras ficam, o grupo some quando não sobra nenhuma e VOLTA quando aparece uma etiqueta nova; nada é apagado', () => {
  const c = cena({ etapas: true });
  const mk = (slug: string, pre = 'label') => { const li = new Elem('LI'), a = new Elem('A'); a.setAttribute('href', `/app/accounts/1/${pre}/${slug}`); a.ancestrais['li'] = li; return { li, a }; };
  const e1 = mk('etapa-agendado'), e2 = mk('etapa-alta'), q = mk('quente'), ec = mk('etapa-perdido', 'contacts/labels');
  const gEtapas = new Elem('LI'), gMisto = new Elem('LI'), gContatos = new Elem('LI');
  gEtapas.todos = [e1.a, e2.a]; gMisto.todos = [e1.a, q.a]; gContatos.todos = [ec.a];
  c.lista['aside a[href*="/label/"], aside a[href*="labels/"]'] = [e1.a, e2.a, q.a, ec.a];
  c.lista['aside li[class*="group/sidebar-section"]'] = [gEtapas, gMisto, gContatos];
  c.passa();
  for (const x of [e1, e2, ec]) assert.equal(x.li.hasAttribute('data-dd-rx-oculto'), true, 'linha de etapa some');
  assert.equal(q.li.hasAttribute('data-dd-rx-oculto'), false, 'etiqueta que não é de etapa fica');
  assert.equal(gEtapas.hasAttribute('data-dd-rx-oculto'), true, 'sem etiqueta à vista: o grupo some'); assert.equal(gContatos.hasAttribute('data-dd-rx-oculto'), true);
  assert.equal(gMisto.hasAttribute('data-dd-rx-oculto'), false, 'ainda sobra uma: o grupo fica');
  // apareceu uma etiqueta nova (que não é de etapa) no grupo que estava escondido: ele VOLTA na passada seguinte
  const nova = mk('remarcar'); gEtapas.todos = [e1.a, e2.a, nova.a]; c.lista['aside a[href*="/label/"], aside a[href*="labels/"]'] = [e1.a, e2.a, q.a, ec.a, nova.a]; c.passa();
  assert.equal(nova.li.hasAttribute('data-dd-rx-oculto'), false); assert.equal(gEtapas.hasAttribute('data-dd-rx-oculto'), false, 'etiqueta nova: o grupo volta');
  // grupo que tem outro link (ex.: «Contatos») nunca some
  const gOutro = new Elem('LI'); gOutro.todos = [ec.a]; gOutro.querySelectorAll = (s: string) => (s === 'a' ? [ec.a, new Elem('A')] : [ec.a]); c.lista['aside li[class*="group/sidebar-section"]'] = [gOutro]; c.passa(); assert.equal(gOutro.hasAttribute('data-dd-rx-oculto'), false);
  c.lista['aside li[class*="group/sidebar-section"]'] = [gEtapas, gMisto, gContatos]; c.desliga(); c.passa(); assert.equal(e1.li.hasAttribute('data-dd-rx-oculto'), false); assert.equal(gContatos.hasAttribute('data-dd-rx-oculto'), false, 'ao voltar para «Atual» tudo reaparece');
});

test('RESTOS DOM (CHATWOOT_MENU_SEM_ETAPAS=0): as etiquetas de etapa FICAM no ☰ — o jeito de voltar a mostrar sem mexer no código; as etiquetas técnicas seguem escondidas', () => {
  const c = cena();
  const li = new Elem('LI'), a = new Elem('A'); a.setAttribute('href', '/app/accounts/1/label/etapa-agendado'); a.ancestrais['li'] = li;
  const li2 = new Elem('LI'), a2 = new Elem('A'); a2.setAttribute('href', '/app/accounts/1/label/resolvida-auto'); a2.ancestrais['li'] = li2;
  const g = new Elem('LI'); g.todos = [a, a2]; c.lista['aside a[href*="/label/"], aside a[href*="labels/"]'] = [a, a2]; c.lista['aside li[class*="group/sidebar-section"]'] = [g]; c.passa();
  assert.equal(li.hasAttribute('data-dd-rx-oculto'), false, 'etapa fica'); assert.equal(li2.hasAttribute('data-dd-rx-oculto'), true, 'técnica some'); assert.equal(g.hasAttribute('data-dd-rx-oculto'), false, 'sobrou uma etiqueta: o grupo fica');
  assert.ok(logicaRestosJs().includes('var RX_ESCONDE_ETAPAS = false;') && logicaRestosJs(true).includes('var RX_ESCONDE_ETAPAS = true;'));
  const on = modoWhatsappJs({ CHATWOOT_MODO_WHATSAPP_CONTAS: '1' } as NodeJS.ProcessEnv, 'https://agente.exemplo'), off = modoWhatsappJs({ CHATWOOT_MODO_WHATSAPP_CONTAS: '1', CHATWOOT_MENU_SEM_ETAPAS: '0' } as NodeJS.ProcessEnv, 'https://agente.exemplo');
  const ligadaComUm = modoWhatsappJs({ CHATWOOT_MODO_WHATSAPP_CONTAS: '1', CHATWOOT_MENU_SEM_ETAPAS: '1' } as NodeJS.ProcessEnv, 'https://agente.exemplo');
  assert.ok(on.includes('var RX_ESCONDE_ETAPAS = true;') && ligadaComUm.includes('var RX_ESCONDE_ETAPAS = true;') && off.includes('var RX_ESCONDE_ETAPAS = false;'), 'ligada por padrão; =0 desliga');
});

test('RESTOS DOM: a bolinha do avatar ganha as iniciais do nome DO PRÓPRIO ITEM (lista, cabeçalho e ficha) e volta ao que era em «Atual»; o avatar de outra pessoa ao lado do paciente (atendente) não muda', () => {
  const c = cena();
  // cada avatar: <bola> dentro de <grupo/avatar> dentro de p1 dentro de p2 — a forma do Chatwoot 4.19
  const avatar = (txt: string, p1: Elem, p2: Elem) => { const s = com('SPAN', txt), grupo = new Elem('SPAN'); s.ancestrais['[class*="group/avatar"]'] = grupo; grupo.pai = p1; p1.pai = p2; return s; };
  // lista: p2 é a linha (.relative.flex.items-start) e o nome é o h4 dela
  const linha = new Elem('DIV'); linha.casa.add('.relative.flex.items-start'); linha.selectors['h4.conversation--user'] = com('H4', 'Léo (teste)');
  const bLista = avatar('L(', new Elem('DIV'), linha);
  // cabeçalho: p1 fica dentro do cabeçalho e guarda o nome
  const cab = new Elem('DIV'), p1cab = new Elem('DIV'); p1cab.ancestrais['[data-wap-cab]'] = cab; p1cab.selectors['span.text-sm.font-medium.truncate'] = com('SPAN', '🎬 Ana (teste)');
  const bCab = avatar('A(', p1cab, new Elem('DIV'));
  // ficha: p2 é o bloco com o título (h3)
  const bloco = new Elem('DIV'); bloco.casa.add('div.flex.flex-col.w-full.gap-2'); bloco.selectors['h3'] = com('H3', 'Maria-Clara (Teste)');
  const bFicha = avatar('M(', new Elem('DIV'), bloco);
  // a ATENDENTE ao lado do paciente: o botão «Agente atribuído» da ficha (p2 não é o bloco do título, mesmo que haja um h3 do paciente em outro lugar), a atendente no cabeçalho (p1 sem o nome), na linha (coluna da direita) e no balão
  const fichaDono = new Elem('DIV'); fichaDono.selectors['h3'] = com('H3', 'Maria-Clara (Teste)'); fichaDono.selectors['h4.conversation--user'] = com('H4', 'Léo (teste)');
  const bAgenteFicha = avatar('AT', new Elem('BUTTON'), fichaDono);
  const cab2 = new Elem('DIV'), p1ag = new Elem('DIV'); p1ag.ancestrais['[data-wap-cab]'] = cab2; // dentro do cabeçalho, mas o pai do avatar dela não tem o nome
  const bAgenteCab = avatar('AT', p1ag, new Elem('DIV'));
  const colunaDireita = new Elem('DIV'); colunaDireita.selectors['h4.conversation--user'] = com('H4', 'Léo (teste)'); // a coluna do texto da linha: NÃO é a linha
  const bAgenteLinha = avatar('AT', new Elem('DIV'), colunaDireita);
  const bBalao = avatar('AT', new Elem('DIV'), new Elem('DIV'));
  const bSemGrupo = com('SPAN', 'XX'); // sem avatar em volta
  c.lista['[class*="group/avatar"] span.select-none'] = [bLista, bCab, bFicha, bAgenteFicha, bAgenteCab, bAgenteLinha, bBalao, bSemGrupo]; c.passa();
  assert.equal(bLista.textos[0]!.nodeValue, 'LT'); assert.equal(bCab.textos[0]!.nodeValue, 'AT'); assert.equal(bFicha.textos[0]!.nodeValue, 'MT');
  for (const [nome, b] of [['agente na ficha', bAgenteFicha], ['agente no cabeçalho', bAgenteCab], ['agente na linha', bAgenteLinha], ['balão', bBalao]] as const) assert.equal(b.textos[0]!.nodeValue, 'AT', nome + ': fica como está');
  assert.equal(bSemGrupo.textos[0]!.nodeValue, 'XX');
  c.passa(); c.passa(); assert.equal(bLista.textos[0]!.nodeValue, 'LT', 'passar de novo não troca duas vezes');
  c.desliga(); c.passa(); assert.equal(bLista.textos[0]!.nodeValue, 'L(', 'em «Atual» a bolinha é a do Chatwoot'); assert.equal(bFicha.textos[0]!.nodeValue, 'M(');
});

test('RESTOS DOM: etiquetas técnicas somem do ☰ (a linha inteira) e da ficha (o chip); as outras ficam; ao voltar para «Atual» reaparecem', () => {
  const c = cena();
  const li = new Elem('LI'), ancora = new Elem('A'); ancora.setAttribute('href', '/app/accounts/1/label/etapa-em-espera'); ancora.ancestrais['li'] = li;
  const li2 = new Elem('LI'), ancora2 = new Elem('A'); ancora2.setAttribute('href', '/app/accounts/1/label/quente'); ancora2.ancestrais['li'] = li2;
  const li3 = new Elem('LI'), ancora3 = new Elem('A'); ancora3.setAttribute('href', '/app/accounts/1/label/kommo-parauapebas'); ancora3.ancestrais['li'] = li3;
  c.lista['aside a[href*="/label/"], aside a[href*="labels/"]'] = [ancora, ancora2, ancora3];
  const chip1 = com('DIV'); chip1.textContent = 'resolvida-auto'; const chip2 = com('DIV'); chip2.textContent = 'quente'; c.lista['.sidebar-labels-wrap .label'] = [chip1, chip2];
  c.passa();
  assert.equal(li.hasAttribute('data-dd-rx-oculto'), true, '«Em espera» sai do menu'); assert.equal(li3.hasAttribute('data-dd-rx-oculto'), true, 'kommo-… sai do menu'); assert.equal(li2.hasAttribute('data-dd-rx-oculto'), false, 'etiqueta que não é de etapa fica');
  assert.equal(chip1.hasAttribute('data-dd-rx-oculto'), true, '«Resolvida auto» sai da ficha'); assert.equal(chip2.hasAttribute('data-dd-rx-oculto'), false, 'outra etiqueta fica');
  c.desliga(); c.passa(); assert.equal(li.hasAttribute('data-dd-rx-oculto'), false); assert.equal(chip1.hasAttribute('data-dd-rx-oculto'), false);
});

test('RESTOS DOM: ☰ — «Pastas» e «Canais» trocam de nome e o código escrito ao lado do número some; ⋮ — os dois itens trocam de texto; janela «antes de resolver» fala em arquivar', () => {
  const c = cena();
  const pastas = com('SPAN', 'Pastas'), canais = com('SPAN', 'Canais'), etq = com('SPAN', 'Etiquetas'); c.lista['aside span.truncate'] = [pastas, canais, etq];
  const codigo = new Elem('BDI'), ponto = new Elem('SPAN'); c.lista['aside a[href*="/inbox/"] .text-n-slate-9'] = [ponto, codigo];
  const bloq = com('SPAN', 'Bloquear Contato'), transc = com('SPAN', 'Enviar Transcrição'), res = com('SPAN', 'Resolver'); c.lista['.conversation-details-wrap .actions--container button span.truncate'] = [res, bloq, transc];
  const jan = com('DIV', 'Resolver conversa', 'Por favor, preencha os seguintes atributos personalizados antes de resolver esta conversa'); c.lista['dialog, [role="dialog"]'] = [jan];
  c.passa();
  assert.equal(pastas.textos[0]!.nodeValue, 'Filtros salvos'); assert.equal(canais.textos[0]!.nodeValue, 'Números'); assert.equal(etq.textos[0]!.nodeValue, 'Etiquetas');
  assert.equal(codigo.hasAttribute('data-dd-rx-oculto'), true); assert.equal(ponto.hasAttribute('data-dd-rx-oculto'), true);
  assert.equal(bloq.textos[0]!.nodeValue, 'Bloquear paciente'); assert.equal(transc.textos[0]!.nodeValue, 'Enviar a conversa por e-mail'); assert.equal(res.textos[0]!.nodeValue, 'Resolver', 'o botão principal é o do CSS do lote 3');
  assert.equal(jan.textos[0]!.nodeValue, 'Arquivar conversa'); assert.match(jan.textos[1]!.nodeValue, /antes de arquivar esta conversa$/);
  c.desliga(); c.passa(); assert.equal(pastas.textos[0]!.nodeValue, 'Pastas'); assert.equal(bloq.textos[0]!.nodeValue, 'Bloquear Contato'); assert.equal(codigo.hasAttribute('data-dd-rx-oculto'), false);
});

// uma linha de resultado da busca, como o Chatwoot a desenha: a > caixa > card[ topo[ (#id + caixa), tempo ], nome[ h5[ «De:» + nome ] ] ]
function linhaDaBusca(de = 'De:') {
  const a = new Elem('A'), caixa = new Elem(), card = new Elem(), topo = new Elem(), idECaixa = new Elem(), tempo = new Elem(), nome = new Elem(), h5 = new Elem('H5'), span = new Elem('SPAN'); span.textContent = de;
  topo.filhos = [idECaixa, tempo]; nome.filhos = [h5]; nome.selectors['h5'] = h5; h5.selectors['span'] = span; card.filhos = [topo, nome]; caixa.filhos = [card]; a.filhos = [caixa];
  return { a, card, idECaixa, tempo, span };
}

test('RESTOS DOM busca: o paciente vira o título da linha (sem «#2836», sem o nome da caixa, sem «De:») só na página de busca; outra linha passa; ao sair do modo volta', () => {
  const c = cena({ url: '/app/accounts/1/search' }); const l = linhaDaBusca(), msg = linhaDaBusca('Atendente Treinamento escreveu:');
  c.lista['main a[href*="/conversations/"]'] = [l.a, msg.a]; c.passa();
  assert.equal(l.card.hasAttribute('data-dd-rx-busca'), true); assert.equal(l.idECaixa.hasAttribute('data-dd-rx-oculto'), true, 'sem número da conversa e sem nome da caixa'); assert.equal(l.span.hasAttribute('data-dd-rx-oculto'), true, 'sem o «De:»'); assert.equal(l.tempo.hasAttribute('data-dd-rx-oculto'), false, 'o tempo fica');
  assert.equal(msg.card.hasAttribute('data-dd-rx-busca'), false, 'resultado de mensagem (sem «De:») não é mexido'); assert.equal(msg.idECaixa.hasAttribute('data-dd-rx-oculto'), false);
  c.desliga(); c.passa(); assert.equal(l.card.hasAttribute('data-dd-rx-busca'), false); assert.equal(l.idECaixa.hasAttribute('data-dd-rx-oculto'), false);
  const fora = cena({ url: '/app/accounts/1/conversations/5' }); const l2 = linhaDaBusca(); fora.lista['main a[href*="/conversations/"]'] = [l2.a]; fora.passa(); assert.equal(l2.card.hasAttribute('data-dd-rx-busca'), false, 'fora da busca nada é marcado');
});

test('RESTOS DOM: uma peça que quebra não derruba as outras; fora da aparência nada é mexido', () => {
  const c = cena(); const a = com('DIV', 'Conversa foi reaberta por Ana'); c.lista['[data-bubble-name="activity"]'] = [a];
  const quebrado = new Elem('A'); quebrado.getAttribute = () => { throw new Error('boom'); }; c.lista['aside a[href*="/label/"]'] = [quebrado];
  c.passa(); assert.equal(a.textos[0]!.nodeValue, 'Ana desarquivou a conversa', 'o histórico trocou mesmo com as etiquetas quebradas');
  const fora = cena({ visual: false }); const b = com('DIV', 'Conversa foi reaberta por Ana'); fora.lista['[data-bubble-name="activity"]'] = [b]; fora.passa(); assert.equal(b.textos[0]!.nodeValue, 'Conversa foi reaberta por Ana');
});

test('10 de 10 (21/12): linha só de etiqueta de máquina some (vazio); conversa antiga guardada em inglês ganha português; etiqueta de gente fica', () => {
  for (const t of ['Atendente Treinamento added ia-pausada', 'Conector clinica-demonstracao added demo-semente, esperando-humano, anuncio', 'Atendente Treinamento adicionou ia-pausada', 'Atendente Treinamento removeu ia-pausada', 'Sofia adicionou kommo-parauapebas, etapa-agendou']) assert.equal(L.fraseDoSistema(t), '', t);
  assert.equal(L.fraseDoSistema('Sofia added quente'), 'Sofia added quente', 'etiqueta de gente fica');
  assert.equal(L.fraseDoSistema('Atendente Treinamento self-assigned this conversation'), 'Atendente Treinamento assumiu a conversa');
  assert.equal(L.fraseDoSistema('Automation System set the priority to high'), 'A automação definiu a prioridade como alta');
  assert.equal(L.fraseDoSistema('Conversation was marked resolved by Ana'), 'Ana arquivou a conversa');
});
