/**
 * Cartão único, a TELA: o script parseia, só entra com a chave, só age na aparência «WhatsApp Web», só lê e escreve texto por `textContent`; a lógica pura
 * (rótulos dos números, quem fica na lista, casar linha com conversa, mensagens públicas, textos aprovados) e um navegador de mentira para a conversa e a lista.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { cartaoUnicoVisualJs, contasDoCartaoUnicoVisual, LOGICA_CARTAO_UNICO_VISUAL_JS, _cartaoUnicoVisualJsSemChave } from './chatwoot-cartao-unico-visual.js';

interface Logica {
  rotuloDaCaixa(i: unknown): { icone: string; nome: string; quatro: string; semIcone: string; texto: string };
  grupoDaPessoa(c: any[]): any[];
  gruposDaLista(c: any[]): any[][];
  casarLinha(l: { nome: string; texto: string }, c: any[], cx: Record<number, any>, todas?: any[]): any | null;
  decidirLista(g: any[], p: Record<number, boolean>): { mostrar: number; esconder: number[]; outra: any } | null;
  mensagensPublicas(p: any[]): Array<{ id: number; entrada: boolean; texto: string; anexo: boolean; citada: boolean; quando: number }>;
  textoVer(n: number, r: any): string;
  textoEsconder(r: any): string;
  tituloDoBloco(r: any): string;
  textoSelo(r: any): string;
  textoAnexo(r: any): string;
  resolvidasAEsconder(l: Array<{ chave: number | string; nome: string; texto: string }>, c: any[], cx: Record<number, any>, todas?: any[]): Array<number | string>;
  nomeRepetidoNaCaixa(c: any[], n: string, cx: number): number;
}
const L = new Function(LOGICA_CARTAO_UNICO_VISUAL_JS)() as Logica;

const NAO_OFICIAL = { id: 2, name: 'WhatsApp da unidade · 5883', channel_type: 'Channel::Api' };
const ANUNCIOS = { id: 10, name: 'WhatsApp anúncios · 0153', channel_type: 'Channel::Whatsapp' };
const CAIXAS = { 2: L.rotuloDaCaixa(NAO_OFICIAL), 10: L.rotuloDaCaixa(ANUNCIOS) };
const conv = (id: number, caixa: number, atividade: number, o: { status?: string; pessoa?: number; nome?: string; previa?: string; naoLidas?: number } = {}) => ({
  id, inbox_id: caixa, status: o.status ?? 'open', last_activity_at: atividade, unread_count: o.naoLidas ?? 0,
  meta: { sender: { id: o.pessoa ?? 500, name: o.nome ?? 'Maria Teste' } },
  ...(o.previa ? { last_non_activity_message: { content: o.previa } } : {}),
});

test('sem a chave o bloco NÃO existe (o menu.js não muda um byte); com conta na chave, existe; lixo é ignorado', () => {
  assert.equal(cartaoUnicoVisualJs({} as NodeJS.ProcessEnv), '');
  assert.equal(cartaoUnicoVisualJs({ CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS: '' } as NodeJS.ProcessEnv), '');
  assert.equal(cartaoUnicoVisualJs({ CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS: 'abc, 0, -2' } as NodeJS.ProcessEnv), '');
  assert.ok(cartaoUnicoVisualJs({ CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS: '1' } as NodeJS.ProcessEnv).length > 1000);
  assert.deepEqual(contasDoCartaoUnicoVisual({ CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS: '1, 7,x,7' } as NodeJS.ProcessEnv), [1, 7]);
  assert.match(cartaoUnicoVisualJs({ CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS: '1, 7' } as NodeJS.ProcessEnv), /CONTAS = \[1,7\]/);
});

test('o JavaScript PARSEIA, sem sobra de marcador, só age na aparência «WhatsApp Web», só lê (GET) e nunca usa innerHTML', () => {
  const js = _cartaoUnicoVisualJsSemChave([1]);
  assert.doesNotThrow(() => new vm.Script(js));
  assert.ok(!js.includes('__CONTAS__') && !js.includes('__LOGICA__'));
  assert.ok(js.includes("hasAttribute('data-dd-wap')") && js.includes('CONTAS.indexOf(Number(c)) >= 0'));
  assert.ok(!js.includes('innerHTML'), 'texto da outra conversa só por textContent / createTextNode');
  assert.ok(!/method:\s*'(POST|PUT|PATCH|DELETE)'/i.test(js), 'nada é gravado no Chatwoot');
  // nota privada nunca é lida para a tela: o filtro está na lógica
  assert.ok(js.includes('m.private === true'));
});

test('rótulos dos números: os que já existem («Não oficial · 5883», «Anúncios · 0153»)', () => {
  assert.equal(CAIXAS[2].texto, '📱 Não oficial · 5883');
  assert.equal(CAIXAS[10].texto, '📢 Anúncios · 0153');
  assert.equal(CAIXAS[10].semIcone, 'Anúncios · 0153');
  assert.equal(L.rotuloDaCaixa({ name: 'WhatsApp da unidade · 5883', channel_type: 'Channel::Whatsapp' }).texto, '📱 Oficial · 5883');
});

test('textos aprovados pela Suzanne (versão 3), exatamente', () => {
  assert.equal(L.textoVer(12, CAIXAS[10]), '📢 Ver 12 mensagens pelo Anúncios · 0153');
  assert.equal(L.textoVer(1, CAIXAS[2]), '📱 Ver 1 mensagem pelo Não oficial · 5883');
  assert.equal(L.textoEsconder(CAIXAS[10]), 'Esconder as mensagens do Anúncios · 0153');
  assert.equal(L.tituloDoBloco(CAIXAS[10]), 'Mensagens pelo 📢 Anúncios · 0153');
  assert.equal(L.textoSelo(CAIXAS[2]), '🔗 Também fala pelo Não oficial · 5883');
  assert.equal(L.textoAnexo(CAIXAS[10]), '📎 anexo — abrir na conversa do Anúncios · 0153');
});

test('grupo da pessoa: só abertas, a mais recente de cada caixa, da mais recente para a mais antiga; menos de 2 caixas = nada', () => {
  const g = L.grupoDaPessoa([conv(1, 2, 100), conv(2, 10, 300), conv(3, 2, 50), conv(4, 10, 999, { status: 'resolved' })]);
  assert.deepEqual(g.map((c) => c.id), [2, 1]);
  assert.deepEqual(L.grupoDaPessoa([conv(1, 2, 100), conv(3, 2, 200)]), []);
  assert.deepEqual(L.grupoDaPessoa([conv(1, 2, 100), conv(4, 10, 999, { status: 'resolved' })]), [], 'resolvida não conta');
  // grupo de WhatsApp nunca entra
  const grupo = { ...conv(5, 10, 400), meta: { sender: { id: 500, name: 'G', identifier: '123@g.us' } } };
  assert.deepEqual(L.grupoDaPessoa([conv(1, 2, 100), grupo]), []);
});

test('lista: só pessoa com 2 caixas abertas vira grupo; duas pessoas não se misturam', () => {
  const gs = L.gruposDaLista([conv(1, 2, 100, { pessoa: 1 }), conv(2, 10, 200, { pessoa: 1 }), conv(3, 2, 100, { pessoa: 2 }), conv(4, 2, 300, { pessoa: 3 })]);
  assert.equal(gs.length, 1);
  assert.deepEqual(gs[0]!.map((c) => c.id), [2, 1]);
});

test('lista: fica a linha da conversa MAIS RECENTE; a outra só some se a mais recente também está na tela', () => {
  const g = L.grupoDaPessoa([conv(1, 2, 100), conv(2, 10, 300)]);
  assert.deepEqual(L.decidirLista(g, { 1: true, 2: true }), { mostrar: 2, esconder: [1], outra: g[1] });
  assert.equal(L.decidirLista(g, { 1: true }), null, 'a recente não está na tela (filtro): NÃO esconde a única que aparece');
  assert.deepEqual(L.decidirLista(g, { 2: true })!.esconder, []);
});

const L1 = (nome: string, texto: string) => ({ nome, texto });

test('casar linha ↔ conversa: nome EXATO + final do número + prévia obrigatória; ambígua = null (a linha fica como está)', () => {
  const a = conv(1, 2, 100, { previa: 'Boa tarde, queria marcar' });
  const b = conv(2, 10, 300, { previa: 'Quero saber o preço' });
  assert.equal(L.casarLinha(L1('Maria Teste', 'Maria Teste Não oficial · 5883 Boa tarde, queria marcar'), [a, b], CAIXAS)!.id, 1);
  assert.equal(L.casarLinha(L1('Maria Teste', 'Maria Teste Anúncios · 0153 Quero saber o preço'), [a, b], CAIXAS)!.id, 2);
  assert.equal(L.casarLinha(L1('Outra Pessoa', 'Outra Pessoa Anúncios · 0153 Quero saber o preço'), [a, b], CAIXAS), null, 'nome diferente');
  assert.equal(L.casarLinha(L1('Maria Teste', 'Maria Teste Não oficial · 5883 outra coisa qualquer'), [a, b], CAIXAS), null, 'sem a prévia na linha não casa');
  const semPrevia = conv(3, 2, 100);
  assert.equal(L.casarLinha(L1('Maria Teste', 'Maria Teste Não oficial · 5883 Imagem'), [semPrevia], CAIXAS), null, 'prévia vazia nunca casa');
  const curta = conv(4, 2, 100, { previa: 'oi' });
  assert.equal(L.casarLinha(L1('Maria Teste', 'Maria Teste Não oficial · 5883 oi'), [curta], CAIXAS), null, 'prévia curta nunca casa');
});

test('CASO 1 do senior: «Maria» nas duas caixas + «Maria Silva» na 5883 — a Maria Silva NÃO some', () => {
  const convs = [
    conv(1, 10, 50, { pessoa: 100, nome: 'Maria', previa: 'ola quero saber' }),
    conv(2, 2, 10, { pessoa: 100, nome: 'Maria', previa: 'bom dia, tudo bem' }),
    conv(3, 2, 40, { pessoa: 200, nome: 'Maria Silva', previa: 'estou com muita dor' }),
  ];
  const caixas = { 2: L.rotuloDaCaixa({ name: 'WhatsApp da unidade · 94 8432-5883', channel_type: 'Channel::Api' }), 10: L.rotuloDaCaixa({ name: 'Anúncios 0153', channel_type: 'Channel::Whatsapp' }) };
  const linhas = [L1('Maria', 'Maria Anúncios · 0153 ola quero saber'), L1('Maria Silva', 'Maria Silva Não oficial · 5883 estou com muita dor'), L1('Maria', 'Maria Não oficial · 5883 bom dia, tudo bem')];
  const g = L.gruposDaLista(convs)[0]!;
  assert.deepEqual(g.map((c) => c.id), [1, 2]);
  const achada: Record<number, boolean> = {};
  const de: Record<number, string> = {};
  for (const l of linhas) { const z = L.casarLinha(l, g, caixas, convs); if (z) { achada[z.id] = true; de[z.id] = l.texto; } }
  assert.equal(achada[3], undefined, 'a linha da Maria Silva não casa com ninguém do grupo');
  const d = L.decidirLista(g, achada)!;
  assert.deepEqual(d.esconder.map((i) => de[i]), ['Maria Não oficial · 5883 bom dia, tudo bem'], 'só some a linha da Maria da 5883, nunca a Maria Silva');
  // se a linha da Maria Silva por acaso tivesse a mesma prévia, outra conversa da loja casando segura tudo
  const gemea = [...convs, conv(9, 2, 5, { pessoa: 300, nome: 'Maria', previa: 'bom dia, tudo bem' })];
  assert.equal(L.casarLinha(L1('Maria', 'Maria Não oficial · 5883 bom dia, tudo bem'), g, caixas, gemea), null, 'outra Maria na loja com a mesma linha = dúvida = mostra');
});

test('CASO 2 do senior: conversa com mensagem NÃO LIDA nunca é escondida da lista', () => {
  const g = L.grupoDaPessoa([conv(1, 10, 50, { previa: 'lembrete automático' }), conv(2, 2, 49, { previa: 'preciso de ajuda', naoLidas: 3 })]);
  assert.deepEqual(L.decidirLista(g, { 1: true, 2: true })!.esconder, []);
  const g2 = L.grupoDaPessoa([conv(1, 10, 50), conv(2, 2, 49, { naoLidas: 0 })]);
  assert.deepEqual(L.decidirLista(g2, { 1: true, 2: true })!.esconder, [2], 'sem não lida, esconde como antes');
});

test('CASO 3 do senior: tela do contato — conversa aberta só com anexo (prévia vazia) NÃO some, nunca esconde aberta; resolvida com prévia boa sai', () => {
  const aberta = conv(5, 2, 90, { pessoa: 9, nome: 'Loide' }); // só anexo: sem prévia
  const velha = conv(4, 2, 10, { pessoa: 9, nome: 'Loide', status: 'resolved', previa: 'Obrigada, até a próxima', naoLidas: 0 });
  const linhas = [
    { chave: 'linha-da-aberta', nome: 'Loide', texto: 'Loide Não oficial · 5883 Imagem' },
    { chave: 'linha-da-velha', nome: 'Loide', texto: 'Loide Não oficial · 5883 Obrigada, até a próxima' },
  ];
  assert.deepEqual(L.resolvidasAEsconder(linhas, [aberta, velha], CAIXAS, [aberta, velha]), [], 'a aberta só com anexo pode ser a dona da linha da resolvida (mesma pessoa, mesma caixa, sem prévia): na dúvida nada some');
  const outraCaixa = conv(8, 10, 95, { pessoa: 9, nome: 'Loide' });
  assert.deepEqual(L.resolvidasAEsconder(linhas, [outraCaixa, velha], CAIXAS, [outraCaixa, velha]), ['linha-da-velha'], 'a sem prévia está em OUTRA caixa: a linha da resolvida é dela');
  const curta = conv(6, 2, 10, { pessoa: 9, nome: 'Loide', status: 'resolved', previa: 'oi' });
  assert.deepEqual(L.resolvidasAEsconder([{ chave: 'x', nome: 'Loide', texto: 'Loide Não oficial · 5883 oi' }], [aberta, curta], CAIXAS, [aberta, curta]), [], 'prévia curta: não decide');
  const abertaComPrevia = conv(7, 2, 90, { pessoa: 9, nome: 'Loide', previa: 'Obrigada, até a próxima' });
  assert.deepEqual(L.resolvidasAEsconder([linhas[1]!], [abertaComPrevia, velha], CAIXAS, [abertaComPrevia, velha]), [], 'a mesma prévia numa ABERTA: ambígua, nada some');
});

test('mesmo nome, outra pessoa, na mesma caixa: o contador avisa (a linha nunca é escondida)', () => {
  const todas = [conv(1, 2, 1, { pessoa: 1, nome: 'Ana Souza' }), conv(2, 2, 2, { pessoa: 9, nome: 'Ana Souza' }), conv(3, 10, 3, { pessoa: 1, nome: 'Ana Souza' })];
  assert.equal(L.nomeRepetidoNaCaixa(todas, 'Ana Souza', 2), 2);
  assert.equal(L.nomeRepetidoNaCaixa(todas, 'Ana Souza', 10), 1);
});

test('mensagens da outra conversa: SÓ públicas de entrada e saída; nota privada, atividade e vazias nunca; mídia vira anexo; em ordem', () => {
  const l = L.mensagensPublicas([
    { id: 3, message_type: 1, content: 'Oi!', created_at: 300, private: false },
    { id: 1, message_type: 0, content: 'Quero marcar', created_at: 100 },
    { id: 2, message_type: 1, content: 'NOTA INTERNA', created_at: 200, private: true },
    { id: 4, message_type: 2, content: 'Conversa resolvida', created_at: 250 },
    { id: 5, message_type: 0, content: '', created_at: 260, attachments: [{ file_type: 'image' }] },
    { id: 6, message_type: 0, content: '   ', created_at: 270 },
    { id: 7, message_type: 1, content: 'Resposta', created_at: 400, content_attributes: { in_reply_to: 1 } },
  ]);
  assert.deepEqual(l.map((m) => m.id), [1, 5, 3, 7]);
  assert.ok(!l.some((m) => m.texto.includes('NOTA INTERNA')));
  assert.deepEqual(l.map((m) => m.entrada), [true, true, false, false]);
  assert.equal(l[1]!.anexo, true);
  assert.equal(l[3]!.citada, true);
});

test('tela do contato: só as RESOLVIDAS saem, nunca as abertas; linha de outra pessoa fica', () => {
  const aberta = conv(1, 2, 100, { previa: 'Sigo aguardando' });
  const resolvida = conv(2, 10, 50, { status: 'resolved', previa: 'Tratamento encerrado', naoLidas: 0 });
  const linhas = [
    { chave: 0, nome: 'Maria Teste', texto: 'Maria Teste Não oficial · 5883 Sigo aguardando' },
    { chave: 1, nome: 'Maria Teste', texto: 'Maria Teste Anúncios · 0153 Tratamento encerrado' },
    { chave: 2, nome: 'Fulano', texto: 'Fulano Anúncios · 0153 Tratamento encerrado' },
  ];
  assert.deepEqual(L.resolvidasAEsconder(linhas, [aberta, resolvida], CAIXAS, [aberta, resolvida]), [1]);
});

// ── o navegador de mentira: a conversa abre com o botão, e o clique abre/fecha o bloco ─────────────────────────

function navegadorDeMentira(o: { selecionada: any; contato: any[]; mensagens: Record<number, any[]>; todas?: any[]; caminho?: string }) {
  const pedidos: string[] = [];
  const mk = (tag = 'div'): any => {
    const e: any = { tag, filhos: [] as any[], attrs: {} as Record<string, string>, className: '', textContent: '', style: { props: {} as Record<string, string>, setProperty(k: string, v: string) { this.props[k] = v; }, removeProperty(k: string) { delete this.props[k]; } }, listeners: {} as Record<string, () => void>, parentElement: null };
    e.classList = {
      contains: (c: string) => e.className.split(/\s+/).includes(c),
      add: (c: string) => { if (!e.classList.contains(c)) e.className = (e.className + ' ' + c).trim(); },
      toggle: (c: string) => { if (e.classList.contains(c)) e.className = e.className.split(/\s+/).filter((x: string) => x !== c).join(' '); else e.classList.add(c); },
    };
    e.setAttribute = (k: string, v: string) => { e.attrs[k] = v; };
    e.getAttribute = (k: string) => (k in e.attrs ? e.attrs[k] : null);
    e.hasAttribute = (k: string) => k in e.attrs;
    e.removeAttribute = (k: string) => { delete e.attrs[k]; };
    e.appendChild = (f: any) => { e.filhos.push(f); f.parentElement = e; return f; };
    e.insertBefore = (f: any) => { e.filhos.unshift(f); f.parentElement = e; return f; };
    e.addEventListener = (n: string, fn: () => void) => { e.listeners[n] = fn; };
    e.remove = () => { if (e.parentElement) e.parentElement.filhos = e.parentElement.filhos.filter((x: any) => x !== e); e.parentElement = null; };
    e.querySelectorAll = (sel: string) => {
      const m = /^li\[(data-dd-cu)\]$/.exec(sel);
      return m ? e.filhos.filter((f: any) => f.tag === 'li' && f.hasAttribute('data-dd-cu')) : [];
    };
    e.querySelector = (sel: string) => {
      const m = /^li\[data-dd-cu(?:="(\d+)")?\]$/.exec(sel);
      if (m) return e.filhos.find((f: any) => f.tag === 'li' && f.hasAttribute('data-dd-cu') && (!m[1] || f.attrs['data-dd-cu'] === m[1])) ?? null;
      return sel === 'li.list-none' ? null : null;
    };
    Object.defineProperty(e, 'firstElementChild', { get: () => e.filhos[0] ?? null });
    return e;
  };
  const painel = mk('div');
  const cabecalho = mk('div');
  painel.appendChild(cabecalho);
  const head = mk('head');
  const agendados: Array<() => void> = [];
  const documento: any = {
    cookie: 'cw_d_session_info=' + encodeURIComponent(JSON.stringify({ 'access-token': 't', client: 'c', uid: 'u' })),
    visibilityState: 'visible',
    head,
    documentElement: Object.assign(mk('html'), { hasAttribute: (n: string) => n === 'data-dd-wap' }),
    createElement: (t: string) => mk(t),
    createTextNode: (t: string) => ({ tag: '#text', textContent: t }),
    getElementById: () => ({ __vue_app__: { config: { globalProperties: { $store: { getters: { getSelectedChat: o.selecionada, getAllConversations: o.todas ?? [], 'inboxes/getInboxes': [NAO_OFICIAL, ANUNCIOS] } } } } } }),
    querySelector: (sel: string) => (sel === '.conversation-panel' ? painel : sel.startsWith('style[') ? head.filhos.find((f: any) => f.tag === 'style') ?? null : null),
    querySelectorAll: () => [],
  };
  const janela: any = {};
  janela.top = janela;
  const resposta = (url: string) => {
    pedidos.push(url);
    const m = /conversations\/(\d+)\/messages/.exec(url);
    if (m) return { payload: o.mensagens[Number(m[1])] ?? [] };
    if (/contacts\/\d+\/conversations/.test(url)) return { payload: o.contato };
    return {};
  };
  const contexto: any = {
    window: janela,
    document: documento,
    location: { pathname: o.caminho ?? '/app/accounts/1/conversations/' + o.selecionada.id },
    fetch: async (url: string, init?: any) => { if (init?.method && init.method !== 'GET') throw new Error('só leitura'); return { ok: true, json: async () => resposta(url) }; },
    setInterval: (fn: () => void) => { agendados.push(fn); return 1; },
    setTimeout: (fn: () => void) => { agendados.push(fn); return 1; },
    console,
    Promise, Date, JSON, Math, Number, String, Array, Object, RegExp, isFinite, isNaN, encodeURIComponent, decodeURIComponent, Error,
  };
  vm.createContext(contexto);
  return { contexto, painel, pedidos, rodar: (js: string) => vm.runInContext(js, contexto), depois: () => new Promise((r) => setTimeout(r, 30)), passada: () => agendados[0]?.() };
}

test('conversa: só as mensagens do número atual; o botão «Ver N mensagens pelo <número>» mostra as PÚBLICAS da outra, e o clique abre e fecha', async () => {
  const sel = { ...conv(2, 10, 300), id: 2 };
  const outra = conv(1, 2, 100);
  const nav = navegadorDeMentira({
    selecionada: sel,
    contato: [sel, outra],
    mensagens: { 1: [
      { id: 1, message_type: 0, content: 'Quero marcar', created_at: 1_800_000_000 },
      { id: 2, message_type: 1, content: 'SEGREDO DA NOTA', created_at: 1_800_000_100, private: true },
      { id: 3, message_type: 1, content: 'Tenho horário amanhã', created_at: 1_800_000_200 },
      { id: 4, message_type: 0, content: '', created_at: 1_800_000_300, attachments: [{ file_type: 'audio' }] },
    ] },
  });
  nav.rodar(_cartaoUnicoVisualJsSemChave([1]));
  await nav.depois();
  const bloco = nav.painel.filhos.find((f: any) => f.tag === 'li');
  assert.ok(bloco, 'o bloco entrou no painel');
  assert.equal(bloco.attrs['data-dd-cu'], '1');
  const botao = bloco.filhos[0];
  assert.equal(botao.textContent, '📱 Ver 3 mensagens pelo Não oficial · 5883', 'a nota privada não conta');
  const caixa = bloco.filhos[1];
  const juntar = (n: any): string => [n.textContent ?? '', n.attrs?.href ?? '', n.href ?? '', ...(n.filhos ?? []).map(juntar)].join(' | ');
  const textos = juntar(caixa);
  assert.ok(textos.includes('Quero marcar') && textos.includes('Tenho horário amanhã'));
  assert.ok(!textos.includes('SEGREDO DA NOTA'), 'nota privada nunca vai para a tela');
  assert.ok(textos.includes('📎 anexo — abrir na conversa do Não oficial · 5883'));
  assert.ok(textos.includes('/app/accounts/1/conversations/1'));
  assert.ok(!bloco.classList.contains('dd-cu-aberto'), 'começa fechado');
  botao.listeners.click();
  assert.ok(bloco.classList.contains('dd-cu-aberto'));
  assert.equal(botao.textContent, 'Esconder as mensagens do Não oficial · 5883');
  botao.listeners.click();
  assert.ok(!bloco.classList.contains('dd-cu-aberto'));
  assert.equal(botao.textContent, '📱 Ver 3 mensagens pelo Não oficial · 5883');
  assert.ok(nav.pedidos.every((u) => !/messages.*private/.test(u)));
  // não repete o bloco a cada passada
  nav.passada();
  await nav.depois();
  assert.equal(nav.painel.filhos.filter((f: any) => f.tag === 'li').length, 1);
});

test('pessoa com UMA caixa só (ou a outra conversa resolvida): nenhum botão, nenhuma mensagem pedida', async () => {
  const sel = { ...conv(2, 10, 300), id: 2 };
  const nav = navegadorDeMentira({ selecionada: sel, contato: [sel, conv(1, 2, 100, { status: 'resolved' })], mensagens: {} });
  nav.rodar(_cartaoUnicoVisualJsSemChave([1]));
  await nav.depois();
  assert.equal(nav.painel.filhos.filter((f: any) => f.tag === 'li').length, 0);
  assert.ok(!nav.pedidos.some((u) => /\/messages/.test(u)));
});

test('conta fora da chave: não pede nada ao Chatwoot e não desenha nada', async () => {
  const sel = { ...conv(2, 10, 300), id: 2 };
  const nav = navegadorDeMentira({ selecionada: sel, contato: [sel, conv(1, 2, 100)], mensagens: { 1: [{ id: 1, message_type: 0, content: 'x', created_at: 1 }] } });
  nav.rodar(_cartaoUnicoVisualJsSemChave([7]));
  await nav.depois();
  assert.equal(nav.pedidos.length, 0);
  assert.equal(nav.painel.filhos.filter((f: any) => f.tag === 'li').length, 0);
});

test('o bloco é independente no menu.js: sem a chave o menu não muda, com ela entra dentro de try/catch', async () => {
  const antes = process.env.CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS;
  try {
    delete process.env.CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS;
    process.env.DATABASE_URL ??= 'postgresql://falso:falso@127.0.0.1:1/falso';
    process.env.KOMMO_SUBDOMAIN ??= 'teste';
    process.env.KOMMO_ACCESS_TOKEN ??= 'token-falso-de-teste';
    process.env.OPENAI_API_KEY ??= 'sk-falso-de-teste-123';
    process.env.SESSION_JWT_SECRET ??= 'segredo-falso-de-teste-com-tamanho-suficiente-123456';
    const { montarMenuJs } = await import('../controllers/funil.controller.js');
    const sem = montarMenuJs('https://agente.exemplo.test');
    assert.ok(!sem.includes('__cartaoUnicoVisualDD'));
    process.env.CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS = '1';
    const com = montarMenuJs('https://agente.exemplo.test');
    assert.ok(com.includes('__cartaoUnicoVisualDD'));
    assert.doesNotThrow(() => new vm.Script(com), 'o menu.js inteiro parseia com o bloco novo');
    assert.ok(com.startsWith(sem.slice(0, 200)));
  } finally {
    if (antes === undefined) delete process.env.CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS;
    else process.env.CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS = antes;
  }
});

test('CASO 3b do senior: resolvida COM mensagem não lida NUNCA some na tela do contato; sem o número de não lidas também não se decide', () => {
  const linha = [{ chave: 'a', nome: 'Loide', texto: 'Loide Não oficial · 5883 preciso remarcar' }];
  const resolvida = (extra: object) => ({ ...conv(4, 2, 10, { pessoa: 9, nome: 'Loide', status: 'resolved', previa: 'preciso remarcar' }), ...extra });
  assert.deepEqual(L.resolvidasAEsconder(linha, [resolvida({ unread_count: 2 })], CAIXAS, [resolvida({ unread_count: 2 })]), []);
  assert.deepEqual(L.resolvidasAEsconder(linha, [resolvida({ unread_count: 0 })], CAIXAS, [resolvida({ unread_count: 0 })]), ['a'], 'lida: sai');
  const sem = resolvida({});
  delete (sem as any).unread_count;
  assert.deepEqual(L.resolvidasAEsconder(linha, [sem], CAIXAS, [sem]), [], 'sem o número de não lidas na resposta: não decide');
});

test('prévia de 6 letras («imagem») não identifica nada; 7 já pode', () => {
  const seis = conv(1, 2, 100, { previa: 'imagem' });
  assert.equal(L.casarLinha(L1('Maria Teste', 'Maria Teste Não oficial · 5883 imagem'), [seis], CAIXAS), null);
  const sete = conv(2, 2, 100, { previa: 'imagem!' });
  assert.equal(L.casarLinha(L1('Maria Teste', 'Maria Teste Não oficial · 5883 imagem!'), [sete], CAIXAS)!.id, 2);
});
