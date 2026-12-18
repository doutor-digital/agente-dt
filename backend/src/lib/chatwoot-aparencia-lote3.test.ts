// Lote 3 da aparência «WhatsApp Web»: funções puras (áudio, rascunho, arquivar), CSS escopado e o JS gerado sem as construções proibidas no modo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { CSS_LOTE3, LOGICA_LOTE3_JS, GLUE_LOTE3_JS } = await import('./chatwoot-aparencia-lote3.js');
const { modoWhatsappJs } = await import('./chatwoot-modo-whatsapp.js');

type Par = { nota: string; audio: string };
type L3 = { duracaoDe(t: string): string; textoDaTranscricao(t: string): string; casarTranscricoes(m: Array<{ id: string; t: string; de?: string }>): Par[]; rascunhosDe(j: string | null): Record<string, string>; rotuloArquivar(t: string): string };
const L = new Function(LOGICA_LOTE3_JS)() as L3;

test('LOTE 3 duração do áudio: parado mostra o total, tocando mostra o tempo que corre', () => {
  assert.equal(L.duracaoDe('0:00 / 0:07'), '0:07');
  assert.equal(L.duracaoDe('00:00 / 01:05'), '1:05');
  assert.equal(L.duracaoDe('0:03 / 0:07'), '0:03');
  assert.equal(L.duracaoDe('2:09 / 10:00'), '2:09');
  assert.equal(L.duracaoDe('sem tempo'), '');
  assert.equal(L.duracaoDe('0:00 / 0:00'), '', 'duração ainda desconhecida: nada a mostrar');
  // áudio com horas (gravação longa)
  assert.equal(L.duracaoDe('0:00 / 1:02:03'), '1:02:03'); assert.equal(L.duracaoDe('00:00:00 / 01:05:09'), '1:05:09');
  assert.equal(L.duracaoDe('0:01:05 / 1:02:03'), '0:01:05'.replace('0:01:05', '1:05'), 'tocando com horas no total: o tempo que corre sem zeros à toa');
  assert.equal(L.duracaoDe('1:00:00 / 1:30:00'), '1:00:00');
});

test('LOTE 3 transcrição: o que está entre « e » — a hora que o paciente falou fica, a hora do balão fora das aspas não entra', () => {
  assert.equal(L.textoDaTranscricao('🔒 🎙️ Transcrição do áudio:\n«Tá bom, fico no aguardo.»'), 'Tá bom, fico no aguardo.');
  assert.equal(L.textoDaTranscricao('🎙️ Transcrição do áudio:\n«Pode ser amanhã às 14:30»'), 'Pode ser amanhã às 14:30', 'a hora DENTRO das aspas é do paciente');
  assert.equal(L.textoDaTranscricao('🎙️ Transcrição do áudio:\n«amanhã às 14:30»'), 'amanhã às 14:30');
  assert.equal(L.textoDaTranscricao('Transcrição do áudio: «Bom dia» 13:44'), 'Bom dia', 'a hora de fora das aspas não entra');
  assert.equal(L.textoDaTranscricao('Transcrição do áudio: «Bom dia» Dec 8, 1:44 PM'), 'Bom dia');
  assert.equal(L.textoDaTranscricao('Transcrição do áudio: «às 9:00 e depois «ok» e às 10:15»'), 'às 9:00 e depois «ok» e às 10:15', 'aspas internas ficam');
  assert.equal(L.textoDaTranscricao('Transcrição do áudio: sem aspas às 14:30'), 'sem aspas às 14:30', 'sem aspas não há o que cortar');
  assert.equal(L.textoDaTranscricao('outra nota qualquer'), '');
  assert.equal(L.textoDaTranscricao(''), '');
  assert.equal(L.textoDaTranscricao('🎙️ Transcrição do áudio:\n«»'), '', 'vazio não vira balão');
});

test('LOTE 3 casamento SEM id (notas antigas): só casa quando não há dúvida — um áudio esperando a cada nota; fora de ordem, histórico cortado ou mensagem no meio = nada casa', () => {
  const m = (...ts: string[]) => ts.map((t, i) => ({ id: `${t}${i}`, t }));
  assert.deepEqual(L.casarTranscricoes(m('a', 'n')), [{ nota: 'n1', audio: 'a0' }]);
  assert.deepEqual(L.casarTranscricoes(m('a', 'n', 'a', 'n')), [{ nota: 'n1', audio: 'a0' }, { nota: 'n3', audio: 'a2' }], 'A, nota A, B, nota B');
  assert.deepEqual(L.casarTranscricoes(m('a', 'a', 'n', 'n')), [], 'dois áudios esperando: a ordem das notas não é garantida (cada webhook transcreve sozinho)');
  assert.deepEqual(L.casarTranscricoes(m('a', 'a', 'n')), [], 'a nota do segundo ainda não veio: não dá para saber de quem é');
  assert.deepEqual(L.casarTranscricoes(m('a', 'n', 'a')), [{ nota: 'n1', audio: 'a0' }], 'o áudio novo no fim, ainda sem nota, não desfaz o que está certo');
  assert.deepEqual(L.casarTranscricoes(m('n', 'a')), [], 'nota antes do áudio');
  assert.deepEqual(L.casarTranscricoes(m('a', 'o', 'n')), [], 'outra mensagem no meio quebra o trecho');
  assert.deepEqual(L.casarTranscricoes(m('a', 'n', 'o', 'a', 'a', 'n')), [{ nota: 'n1', audio: 'a0' }], 'o trecho de depois (2 áudios, 1 nota) fica sem casar');
  assert.deepEqual(L.casarTranscricoes(m('o', 'a', 'n', 'o', 'a', 'n', 'o')), [{ nota: 'n2', audio: 'a1' }, { nota: 'n5', audio: 'a4' }], 'trechos separados casam cada um');
  // histórico cortado: o áudio A ficou na página antiga; na tela só B, nota A, nota B
  assert.deepEqual(L.casarTranscricoes(m('a', 'n', 'n')), [], 'duas notas para um áudio: B NÃO recebe o texto de A');
  assert.deepEqual(L.casarTranscricoes(m('n', 'a', 'n')), [], 'nota de áudio mais antigo antes: sem como saber, nada casa');
  assert.deepEqual(L.casarTranscricoes(m('a', 'a')), []); assert.deepEqual(L.casarTranscricoes(m('n')), []); assert.deepEqual(L.casarTranscricoes([]), []);
});

test('LOTE 3 casamento COM id (notas novas): fora de ordem, histórico cortado e mistura com notas antigas', () => {
  const a = (id: string) => ({ id, t: 'a' }), n = (id: string, de = '') => ({ id, t: 'n', de });
  // cenário 1 do sênior: áudio A, áudio B, nota B, nota A (cada webhook transcreve sozinho)
  assert.deepEqual(L.casarTranscricoes([a('A'), a('B'), n('nB', 'B'), n('nA', 'A')]).sort((x, y) => x.nota.localeCompare(y.nota)), [{ nota: 'nA', audio: 'A' }, { nota: 'nB', audio: 'B' }]);
  assert.deepEqual(L.casarTranscricoes([a('A'), a('B'), n('nA', 'A'), n('nB', 'B')]).length, 2, 'e na ordem também');
  // cenário 2 do sênior: o áudio A ficou na página antiga; na tela B, nota A, nota B
  assert.deepEqual(L.casarTranscricoes([a('B'), n('nA', 'A'), n('nB', 'B')]), [{ nota: 'nB', audio: 'B' }], 'B recebe a SUA; a nota de A fica de fora (visível)');
  // nota nova de um áudio que não está na tela nunca casa com outro áudio
  assert.deepEqual(L.casarTranscricoes([a('B'), n('nA', 'A')]), []);
  // mistura: nota nova por id e nota antiga resolvida pela regra «um áudio esperando»
  assert.deepEqual(L.casarTranscricoes([a('A'), a('B'), n('nB', 'B'), n('antiga')]), [{ nota: 'nB', audio: 'B' }, { nota: 'antiga', audio: 'A' }], 'tirados os casados por id, sobra um áudio para a nota antiga');
  assert.deepEqual(L.casarTranscricoes([a('A'), a('B'), n('nB', 'B'), n('antiga1'), n('antiga2')]), [{ nota: 'nB', audio: 'B' }], 'duas antigas para um áudio: dúvida');
  // duas notas dizendo ser do mesmo áudio: só a primeira casa
  assert.deepEqual(L.casarTranscricoes([a('A'), n('n1', 'A'), n('n2', 'A')]), [{ nota: 'n1', audio: 'A' }]);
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
  const linhas = CSS_LOTE3.split('\n').filter((l) => l && !l.startsWith('/*') && l !== '}' && !/^@media[^{]*\{$/.test(l));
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
  // «Arquivar»/«Desarquivar» tem de APARECER no celular: o CSS do topo esconde os FILHOS do botão (`button > *`), então o texto vai no ::after do próprio botão; desarquivar tem ícone próprio
  const cel = CSS_LOTE3.slice(CSS_LOTE3.indexOf('@media (max-width:767px){\n'));
  assert.ok(cel.includes('[data-wap-arq] button:first-of-type::after{content:"Arquivar"') && cel.includes('[data-wap-arq=des] button:first-of-type::after{content:"Desarquivar"'), 'o rótulo no celular fica no ::after do botão');
  assert.ok(!/button\s*>\s*\*[^}]*content:"(Des)?arquivar/i.test(cel), 'e não num filho que o outro CSS esconde');
  const mascara = (re: RegExp) => CSS_LOTE3.split('\n').filter((l) => re.test(l)).map((l) => /mask:(url\("[^"]+"\))/.exec(l)![1]);
  const [mArq, mDes] = [mascara(/\.resolve-actions\[data-wap-arq\] > div > button:first-of-type::before\{/)[0], mascara(/\.resolve-actions\[data-wap-arq=des\] > div > button:first-of-type::before\{/)[0]];
  assert.ok(mArq && mDes && mArq !== mDes, 'o ícone de reabrir é outro (caixa com seta para cima)');
  assert.ok(decodeURIComponent(mDes!).includes("m9 15 3-3 3 3"), 'seta para cima');
});

test('LOTE 3 JS gerado: entra no modo, só mexe com html[data-dd-wap], desfaz ao voltar a «Atual» e não usa o que o modo proíbe', () => {
  const js = modoWhatsappJs({ CHATWOOT_MODO_WHATSAPP_CONTAS: '1' } as NodeJS.ProcessEnv);
  assert.ok(js.includes('function atualizarLote3()') && js.includes('function limparLote3()') && GLUE_LOTE3_JS.includes('if (!visualWap())'), 'liga só com html[data-dd-wap] (visualWap)');
  assert.ok(!js.includes('wapLigado'), 'uma checagem só, a visualWap');
  assert.ok(!js.includes('__LOTE3__'), 'o marcador foi substituído');
  const bloco = js.slice(js.indexOf('var L3 = (function(){'), js.indexOf('function atualizarLote3()') + 700);
  assert.ok(bloco.includes('function transcricaoNoBalao()'));
  for (const proibido of ['MutationObserver', 'setTimeout', 'setInterval', 'innerHTML', 'eval(', 'document.addEventListener', '`']) assert.ok(!bloco.includes(proibido), `proibido: ${proibido}`);
  assert.ok(!/\.(post|put|patch|delete)\(/.test(bloco), 'nenhuma escrita no Chatwoot');
  assert.doesNotThrow(() => new Function(js.replace(/^\s*<script[^>]*>|<\/script>\s*$/g, '')), 'sintaxe do JS gerado');
});


// ── a parte que usa a tela, num DOM de mentira (itens da reprova do #651: transcrição no áudio certo, «Rascunho:» na conversa certa, nota só some quando entrou no balão) ──
class El {
  attrs = new Map<string, string>(); filhos: El[] = []; parentNode: El | null = null; style: Record<string, string> = {}; escritas = 0;
  private _t = '';
  constructor(public tag = 'div', public className = '') {}
  get textContent(): string { return this.filhos.length ? this.filhos.map((f) => f.textContent).join('') : this._t; }
  set textContent(v: string) { this._t = v; this.escritas++; }
  setAttribute(k: string, v: string) { this.attrs.set(k, String(v)); } getAttribute(k: string) { return this.attrs.get(k) ?? null; }
  hasAttribute(k: string) { return this.attrs.has(k); } removeAttribute(k: string) { this.attrs.delete(k); }
  ouvintes = new Map<string, Array<(e: unknown) => void>>();
  addEventListener(t: string, f: (e: unknown) => void) { const l = this.ouvintes.get(t) ?? []; l.push(f); this.ouvintes.set(t, l); }
  dispara(t: string) { for (const f of this.ouvintes.get(t) ?? []) f({ target: this, stopPropagation() {}, preventDefault() {} }); }
  appendChild(e: El) { this.filhos.push(e); e.parentNode = this; return e; }
  removeChild(e: El) { this.filhos.splice(this.filhos.indexOf(e), 1); e.parentNode = null; return e; }
  desc(): El[] { return this.filhos.flatMap((f) => [f, ...f.desc()]); }
  casaSimples(c: string): boolean {
    const m = /^([a-z0-9]*)((?:\.[\w-]+)*)((?:\[[\w-]+(?:=[^\]]*)?\])*)$/.exec(c); if (!m) return false;
    if (m[1] && m[1] !== this.tag) return false;
    for (const k of (m[2] ?? '').split('.').filter(Boolean)) if (!this.className.split(/\s+/).includes(k)) return false;
    for (const a of (m[3] ?? '').matchAll(/\[([\w-]+)(?:=([^\]]*))?\]/g)) { const v = this.attrs.get(a[1]!); if (v === undefined || (a[2] !== undefined && v !== a[2])) return false; }
    return true;
  }
  casa(comps: Array<{ c: string; rel: string }>, i: number): boolean {
    if (!this.casaSimples(comps[i]!.c)) return false;
    if (i === 0) return true;
    if (comps[i]!.rel === '>') return !!this.parentNode && this.parentNode.casa(comps, i - 1);
    for (let p = this.parentNode; p; p = p.parentNode) if (p.casa(comps, i - 1)) return true;
    return false;
  }
  querySelectorAll(sel: string): El[] {
    const out = new Set<El>();
    for (const alt of sel.split(',')) {
      const toks = alt.trim().replace(/\s*>\s*/g, ' > ').split(/\s+/).filter(Boolean), comps: Array<{ c: string; rel: string }> = [];
      for (let k = 0; k < toks.length; k++) { if (toks[k] === '>') continue; comps.push({ c: toks[k]!, rel: toks[k - 1] === '>' ? '>' : ' ' }); }
      for (const e of this.desc()) if (e.casa(comps, comps.length - 1)) out.add(e);
    }
    return [...out];
  }
  querySelector(sel: string): El | null { return this.querySelectorAll(sel)[0] ?? null; }
}
const el = (tag: string, cls = '', attrs: Record<string, string> = {}, filhos: El[] = [], texto = ''): El => { const e = new El(tag, cls); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); filhos.forEach((f) => e.appendChild(f)); if (texto) e.textContent = texto; return e; };
type M = { id: number; private?: boolean; message_type?: number; content?: string; attachments?: Array<{ file_type: string }>; content_attributes?: Record<string, unknown> };
const audio = (id: number): M => ({ id, message_type: 0, content: '', attachments: [{ file_type: 'audio' }] });
const nota = (id: number, texto: string, de?: number): M => ({ id, message_type: 1, private: true, content: `🎙️ Transcrição do áudio:\n«${texto}»`, ...(de ? { content_attributes: { dd_transcricao_de: de } } : {}) });
const texto = (id: number, t: string): M => ({ id, message_type: 0, content: t });

function cena(msgs: M[], opts: { conversas?: Array<{ id: number; nome: string }>; linhas?: string[]; rascunhos?: Record<string, string> } = {}) {
  const raiz = el('div');
  const painel = el('ul', 'conversation-panel'); raiz.appendChild(painel);
  const cont = new Map<number, El>();
  const montar = (m: M) => {
    const bolha = el('div', 'left-bubble', m.attachments ? { 'data-bubble-name': 'audio' } : {});
    const c = el('div', 'message-bubble-container', { 'data-message-id': String(m.id) }, [bolha]);
    if (m.private) bolha.appendChild(el('div', 'prose', {}, [], m.content ?? ''));
    painel.appendChild(c); cont.set(m.id, c);
  };
  msgs.forEach(montar);
  const lista = el('div', 'conversations-list');
  const linhas = (opts.linhas ?? []).map((nome) => { const pv = el('div', 'leading-6'); const l = el('div', 'relative flex items-start', {}, [el('h4', '', {}, [], nome), pv]); lista.appendChild(l); return { l, pv }; });
  raiz.appendChild(lista);
  const store = { messages: msgs as unknown[] };
  const conversas = (opts.conversas ?? []).map((c) => ({ id: c.id, meta: { sender: { name: c.nome } } }));
  const ctx: Record<string, unknown> = {
    document: { querySelectorAll: (s: string) => raiz.querySelectorAll(s), createElement: (t: string) => new El(t), documentElement: el('html'), body: el('body') },
    localStorage: { getItem: (k: string) => (k === 'draftMessages' ? JSON.stringify(opts.rascunhos ?? {}) : null) },
    Date, JSON, Math, Number, String, Object, Array, RegExp, Error,
    STORE: { getters: { getAllConversations: conversas } }, CHAT: { id: 1, messages: store.messages }, LIGADO: true,
  };
  vm.createContext(ctx);
  vm.runInContext(`function visualWap(){ return LIGADO; } function conversa(){ return CHAT; } function loja(){ return STORE; }
    var L3 = (function(){${LOGICA_LOTE3_JS}})();${GLUE_LOTE3_JS}`, ctx);
  const passar = () => vm.runInContext('atualizarLote3()', ctx);
  const tr = (id: number) => cont.get(id)!.querySelector('.left-bubble')!.querySelector('[data-wap-tr]');
  const escondida = (id: number) => cont.get(id)!.hasAttribute('data-wap-tr-nota');
  return { ctx, raiz, painel, cont, store, linhas, passar, tr, escondida, montar, liga: (v: boolean) => { ctx.LIGADO = v; } };
}

test('LOTE 3 FOTO DO PACIENTE no áudio: a foto do contato da conversa aberta vira --dd-foto-pac no <html>; sem foto, endereço estranho ou visual «Atual», fica o boneco', () => {
  const c = cena([audio(1)]);
  const html = c.ctx.document as { documentElement: El };
  const h = html.documentElement;
  const vars: Record<string, string> = {};
  (h as unknown as { style: unknown }).style = { setProperty: (k: string, v: string) => { vars[k] = v; }, removeProperty: (k: string) => { delete vars[k]; } };
  const chat = c.ctx.CHAT as { id: number; meta?: { sender: { thumbnail?: unknown } } };
  const foto = (u: unknown) => { chat.meta = { sender: { thumbnail: u } }; c.passar(); };
  foto('https://cdn.exemplo.test/fotos/a.jpg');
  assert.ok(h.hasAttribute('data-dd-foto-pac'));
  assert.equal(vars['--dd-foto-pac'], 'url("https://cdn.exemplo.test/fotos/a.jpg")');
  foto('https://cdn.exemplo.test/b c".jpg');
  assert.equal(vars['--dd-foto-pac'], 'url("https://cdn.exemplo.test/b%20c%22.jpg")', 'aspas e espaço não fecham o url(...)');
  foto('javascript:alert(1)');
  assert.ok(!h.hasAttribute('data-dd-foto-pac') && !('--dd-foto-pac' in vars), 'só http(s)');
  foto('');
  assert.ok(!h.hasAttribute('data-dd-foto-pac'), 'contato sem foto: boneco');
  chat.meta = { sender: { thumbnail: 'https://cdn.exemplo.test/grupo.jpg', identifier: '120000000000000000@g.us' } as { thumbnail?: unknown } }; c.passar();
  assert.ok(!h.hasAttribute('data-dd-foto-pac'), 'conversa de grupo: a foto é do grupo, fica o boneco');
  foto('https://cdn.exemplo.test/fotos/a.jpg');
  c.liga(false); c.passar();
  assert.ok(!h.hasAttribute('data-dd-foto-pac') && !('--dd-foto-pac' in vars), 'visual «Atual»: limpa');
  // o CSS só troca o boneco no balão da ESQUERDA (o paciente) e mantém o microfone por cima
  const regraFoto = CSS_LOTE3.split('\n').find((l) => l.includes('[data-dd-foto-pac] .left-bubble[data-bubble-name=audio] .skip-context-menu > div::before{'));
  assert.ok(regraFoto && regraFoto.includes('var(--dd-foto-pac) center/cover no-repeat') && regraFoto.indexOf('data:image/svg+xml') < regraFoto.indexOf('var(--dd-foto-pac)'));
  assert.ok(regraFoto!.indexOf('var(--dd-foto-pac)') < regraFoto!.lastIndexOf('data:image/svg+xml'), 'o boneco fica POR BAIXO da foto: foto que não carrega mostra o boneco, não um círculo vazio');
  assert.ok(!CSS_LOTE3.includes('[data-dd-foto-pac] .right-bubble'), 'áudio que a clínica manda não ganha a foto do paciente');
});

test('LOTE 3 DOM — transcrição NOVA (com o id do áudio): fora de ordem, cada texto vai para o SEU áudio e as notas somem', () => {
  // áudio A, áudio B, nota B, nota A: cada webhook transcreve sozinho
  const c = cena([audio(1), audio(2), nota(3, 'texto do segundo', 2), nota(4, 'texto do primeiro', 1)]);
  c.passar();
  assert.equal(c.tr(1)!.textContent, 'texto do primeiro'); assert.equal(c.tr(2)!.textContent, 'texto do segundo');
  assert.deepEqual([3, 4].map(c.escondida), [true, true]);
  assert.deepEqual([1, 2].map(c.escondida), [false, false], 'só as notas somem');
  // a 2ª passada não escreve de novo (sem custo nem piscar)
  const antes = [c.tr(1)!, c.tr(2)!].map((d) => (d as El).escritas); c.passar();
  assert.deepEqual([c.tr(1)!, c.tr(2)!].map((d) => (d as El).escritas), antes, 'só escreve quando muda');
  assert.equal(c.cont.get(1)!.querySelector('.left-bubble')!.querySelectorAll('[data-wap-tr]').length, 1, 'um texto por balão');
  // histórico cortado: o áudio A ficou na página antiga; na tela B, nota de A, nota de B
  const h = cena([audio(2), nota(3, 'de A (fora da tela)', 1), nota(4, 'de B', 2)]); h.passar();
  assert.equal(h.tr(2)!.textContent, 'de B', 'B recebe a SUA transcrição'); assert.equal(h.escondida(3), false, 'a nota do áudio que não está na tela fica visível'); assert.equal(h.escondida(4), true);
});

test('LOTE 3 DOM — transcrição ANTIGA (sem id): só casa quando não há dúvida; fora de ordem e histórico cortado deixam as notas visíveis e os balões sem texto', () => {
  const casa = cena([audio(1), nota(2, 'um'), audio(3), nota(4, 'dois')]); casa.passar();
  assert.equal(casa.tr(1)!.textContent, 'um'); assert.equal(casa.tr(3)!.textContent, 'dois'); assert.deepEqual([2, 4].map(casa.escondida), [true, true]);
  // sem id e dois áudios esperando: a ordem das notas não é garantida
  const dois = cena([audio(1), audio(2), nota(3, 'a'), nota(4, 'b')]); dois.passar();
  assert.deepEqual([1, 2].map((i) => dois.tr(i)), [null, null]); assert.deepEqual([3, 4].map(dois.escondida), [false, false]);
  // histórico cortado: B, nota A, nota B
  const cortado = cena([audio(2), nota(3, 'de A'), nota(4, 'de B')]); cortado.passar();
  assert.equal(cortado.tr(2), null, 'B NÃO recebe o texto de A'); assert.deepEqual([3, 4].map(cortado.escondida), [false, false]);
});

test('LOTE 3 DOM — transcrição: na dúvida a nota FICA visível e nenhum balão ganha texto errado (falta a nota de um dos áudios; nota sem áudio; mensagem no meio)', () => {
  const falta = cena([audio(1), audio(2), nota(3, 'de qual?')]); falta.passar();
  assert.equal(falta.tr(1), null); assert.equal(falta.tr(2), null); assert.equal(falta.escondida(3), false, 'a nota segue na conversa');
  const meio = cena([audio(1), texto(2, 'oi'), nota(3, 'x')]); meio.passar();
  assert.equal(meio.tr(1), null); assert.equal(meio.escondida(3), false);
  const solta = cena([nota(1, 'sem áudio')]); solta.passar(); assert.equal(solta.escondida(1), false);
  // se o casamento deixa de ser certo (chegou outro áudio), tudo volta como estava: sem texto no balão e com a nota visível
  const c = cena([audio(1), nota(2, 'um')]); c.passar(); assert.equal(c.escondida(2), true);
  c.store.messages.push(audio(3)); c.montar(c.store.messages[2] as M); c.store.messages.push(nota(4, 'dois')); c.montar(c.store.messages[3] as M);
  c.passar();
  assert.equal(c.tr(3)!.textContent, 'dois', 'a sequência A, nota A, B, nota B segue certa');
  c.store.messages.push(audio(5)); c.montar(c.store.messages[4] as M); c.passar();
  assert.equal(c.tr(1)!.textContent, 'um', 'o áudio novo no fim não desfaz o que já estava certo');
});

test('LOTE 3 DOM — a 1ª nota do dia leva o selo do dia junto: não some (e o texto não vai para o balão)', () => {
  const c = cena([audio(1), nota(2, 'oi', 1), audio(3), nota(4, 'dois', 3)]);
  c.cont.get(2)!.setAttribute('data-dd-dia', 'Hoje'); c.passar();
  assert.equal(c.escondida(2), false, 'o selo do dia fica'); assert.equal(c.tr(1), null);
  assert.equal(c.tr(3)!.textContent, 'dois'); assert.equal(c.escondida(4), true, 'as outras seguem normais');
});

test('LOTE 3 DOM — só nota que COMEÇA com «🎙️ Transcrição do áudio:» conta (sem o seletor do emoji também)', () => {
  const c = cena([audio(1), { id: 2, message_type: 1, private: true, content: 'recado: 🎙️ Transcrição do áudio: «x»', content_attributes: { dd_transcricao_de: 1 } }]); c.passar();
  assert.equal(c.tr(1), null); assert.equal(c.escondida(2), false);
  const d = cena([audio(1), { id: 2, message_type: 1, private: true, content: '\u{1F399} Transcrição do áudio:\n«sem seletor»', content_attributes: { dd_transcricao_de: 1 } }]); d.passar();
  assert.equal(d.tr(1)!.textContent, 'sem seletor');
});

test('LOTE 3 DOM — transcrição: só a nota PRIVADA «Transcrição do áudio» é escondida; o paciente que escreve essas palavras NUNCA some, e a hora falada fica inteira', () => {
  const c = cena([audio(1), nota(2, 'marcado para amanhã às 14:30'), texto(3, 'Transcrição do áudio: «oi»'), { id: 4, message_type: 1, private: true, content: 'nota da equipe: Transcrição do áudio ficou ruim' }]);
  c.passar();
  assert.equal(c.tr(1)!.textContent, 'marcado para amanhã às 14:30');
  assert.equal(c.escondida(2), true);
  assert.equal(c.escondida(3), false, 'mensagem do paciente com as mesmas palavras: fica');
  assert.equal(c.tr(3), null);
  // nota privada que menciona a expressão mas não tem as aspas da transcrição e não casa com áudio: fica
  assert.equal(c.escondida(4), false);
  // mensagem NÃO privada do tipo 1 (nossa) com o prefixo também não é nota: fica
  const d = cena([audio(1), { id: 2, message_type: 1, private: false, content: '🎙️ Transcrição do áudio:\n«ola»' }]); d.passar();
  assert.equal(d.tr(1), null); assert.equal(d.escondida(2), false);
});

test('LOTE 3 DOM — o áudio que a CLÍNICA mandou não ganha transcrição e não atrapalha o casamento do áudio do paciente', () => {
  const clinica: M = { id: 2, message_type: 1, content: '', attachments: [{ file_type: 'audio' }] };
  const c = cena([audio(1), clinica, nota(3, 'fala do paciente')]); c.passar();
  assert.equal(c.tr(1)!.textContent, 'fala do paciente'); assert.equal(c.tr(2), null, 'o áudio da clínica fica sem texto'); assert.equal(c.escondida(3), true);
  const d = cena([clinica, audio(4), nota(5, 'outra')]); d.passar();
  assert.equal(d.tr(4)!.textContent, 'outra'); assert.equal(d.tr(2), null);
});

test('LOTE 3 DOM — trocar de conversa não faz a transcrição piscar: com os balões antigos na tela e a loja já na conversa nova (ou ainda vazia), nada é mexido', () => {
  const c = cena([audio(1), nota(2, 'oi')]);
  c.passar(); assert.ok(c.tr(1)); assert.equal(c.escondida(2), true);
  const d = c.tr(1)!;
  // a loja passa para outra conversa (ids que a tela ainda não tem)
  c.ctx.CHAT = { id: 2, messages: [audio(91), nota(92, 'outra')] }; c.passar();
  assert.equal(c.tr(1), d, 'o texto do balão continua o mesmo nó (não foi tirado nem refeito)'); assert.equal(c.escondida(2), true);
  // a loja ainda carregando (sem mensagens): idem
  c.ctx.CHAT = { id: 2, messages: [] }; c.passar();
  assert.equal(c.tr(1), d); assert.equal(c.escondida(2), true);
});

test('LOTE 3 DOM — data flutuante: a rolagem do próprio Chatwoot (abrir a conversa, mensagem nova no fim) não mostra a data; a da pessoa mostra', () => {
  const c = cena([audio(1)]);
  const dia = { getAttribute: () => 'ONTEM', getBoundingClientRect: () => ({ top: 0 }) };
  const sc = (topo: number) => ({ getBoundingClientRect: () => ({ top: 0, left: 0, width: 300 }), querySelectorAll: () => [dia], scrollHeight: 1000, clientHeight: 400, scrollTop: topo });
  const ligada = () => vm.runInContext('!!(pillDF && pillDF.hasAttribute("data-on"))', c.ctx);
  const rolar = (topo: number) => { c.ctx.SC = sc(topo); vm.runInContext('dataFlutuante(SC)', c.ctx); };
  rolar(600); assert.equal(ligada(), false, 'logo ao abrir a conversa o Chatwoot rola sozinho até o fim');
  vm.runInContext('dfDesde = 0', c.ctx);
  rolar(600); assert.equal(ligada(), false, 'segue no fim (mensagem nova): não é a pessoa rolando');
  rolar(200); assert.equal(ligada(), true, 'a pessoa subiu: mostra a data');
  vm.runInContext('pillDF.removeAttribute("data-on")', c.ctx);
  c.ctx.CHAT = { id: 5, messages: [] }; rolar(200); assert.equal(ligada(), false, 'conversa nova: de novo o 1,5 s de silêncio');
});

test('LOTE 3 — «Arquivar»: o CSS e o JS usam o MESMO botão (o 1º botão, filho direto do span.truncate) e o CSS só vale para o botão principal, nunca para os itens «Adiar» / «Deixar pendente» do menu ⌄', () => {
  const sel = 'button:first-of-type > span.truncate';
  assert.ok(GLUE_LOTE3_JS.includes(`querySelector('${sel}')`));
  // no CSS o botão é filho direto da caixa do botão (`.resolve-actions > div > button`); os itens do menu ficam dentro de ul > li e não casam
  assert.ok(CSS_LOTE3.includes(`[data-wap-arq] > div > ${sel}{`) && CSS_LOTE3.includes(`[data-wap-arq] > div > ${sel}::after`));
  assert.ok(!/\.resolve-actions\[data-wap-arq(=des)?\] button:first-of-type > span\.truncate/.test(CSS_LOTE3), 'o rótulo não pode pegar os itens do menu (os dois viravam «Arquivar»)');
});

test('LOTE 3 DOM — voltar a «Atual» desfaz: o texto sai do balão, a nota volta e os atributos somem', () => {
  const c = cena([audio(1), nota(2, 'oi')], { linhas: ['Fulano'], conversas: [{ id: 7, nome: 'Fulano' }], rascunhos: { 'draft-7-REPLY': 'olá' } });
  c.passar(); assert.ok(c.tr(1)); assert.equal(c.linhas[0]!.pv.getAttribute('data-wap-rasc'), 'olá');
  c.liga(false); c.passar();
  assert.equal(c.tr(1), null); assert.equal(c.escondida(2), false); assert.equal(c.linhas[0]!.pv.hasAttribute('data-wap-rasc'), false);
});

test('LOTE 3 DOM — «Rascunho:» só na conversa certa: dois contatos com o mesmo nome = nenhum recebe; nome único recebe só o dele', () => {
  const dup = cena([], { linhas: ['Maria Souza', 'Maria Souza'], conversas: [{ id: 10, nome: 'Maria Souza' }, { id: 11, nome: 'Maria Souza' }], rascunhos: { 'draft-10-REPLY': 'rascunho da 10' } });
  dup.passar();
  assert.deepEqual(dup.linhas.map((l) => l.pv.hasAttribute('data-wap-rasc')), [false, false], 'não dá para saber de qual é: nenhuma mostra');
  const ok = cena([], { linhas: ['Maria Souza', 'João Lima'], conversas: [{ id: 10, nome: 'Maria Souza' }, { id: 12, nome: 'João Lima' }], rascunhos: { 'draft-12-REPLY': '  *olá* tudo bem  ' } });
  ok.passar();
  assert.deepEqual(ok.linhas.map((l) => l.pv.getAttribute('data-wap-rasc')), [null, 'olá tudo bem'], 'só a do João');
  // o nome com caixa/espaço diferente casa; o rascunho apagado tira a marca
  const mix = cena([], { linhas: ['  maria souza '], conversas: [{ id: 10, nome: 'Maria Souza' }], rascunhos: { 'draft-10-REPLY': 'x' } }); mix.passar();
  assert.equal(mix.linhas[0]!.pv.getAttribute('data-wap-rasc'), 'x');
});

test('LOTE 3 no modo: «Atual» limpa também o lote 3 (limparAparencia), a aparência liga ANTES do app instalável e a Treinamento só tem o texto certo no comentário', () => {
  const js = modoWhatsappJs({ CHATWOOT_MODO_WHATSAPP_CONTAS: '1' } as NodeJS.ProcessEnv);
  const la = js.slice(js.indexOf('function limparAparencia(){'), js.indexOf('// o item «Aparência» do menu do perfil'));
  assert.ok(la.includes('limparLote3()'), 'voltar a «Atual» pela chave limpa o lote 3 na hora');
  const ps = js.slice(js.indexOf('function passar(){'));
  assert.ok(ps.indexOf('atualizarAparencia();') < ps.indexOf('instalarApp();'), 'o data-dd-wap vem antes do app (senão o manifesto atrasa 1 s)');
});

test('LOTE 3 CSS — transcrição: 2 linhas que ESMAECEM (máscara de gradiente, não reticências); cursor de mão e máscara só quando corta; aberta mostra tudo', () => {
  const regra = (t: string) => CSS_LOTE3.split('\n').filter((l) => l.includes(t));
  const base = regra('[data-wap-tr]{order:9')[0]!;
  assert.ok(base.includes('max-height:2.9em') && base.includes('overflow:hidden') && base.includes('box-sizing:content-box'), '2 linhas de 1,45 = 2,9em');
  assert.ok(!base.includes('line-clamp') && !base.includes('-webkit-box') && !base.includes('cursor'), 'sem reticências e sem mão na transcrição curta');
  assert.ok(!CSS_LOTE3.includes('line-clamp'), 'nenhum corte com reticências em lugar nenhum do lote 3');
  const corta = regra('[data-wap-tr][data-wap-tr-corta]{')[0]!;
  assert.ok(corta.includes('cursor:pointer') && corta.includes('mask:linear-gradient(#000,#000) top/100% calc(100% - 1.45em) no-repeat,linear-gradient(90deg,#000 55%,transparent 96%) bottom/100% 1.45em no-repeat'), 'a última linha esmaece para a direita');
  const aberta = regra('[data-wap-tr][data-wap-tr-aberta]{')[0]!;
  assert.ok(aberta.includes('max-height:none') && aberta.includes('mask:none') && aberta.includes('cursor:text'));
});

test('LOTE 3 DOM — transcrição curta (cabe em 2 linhas): sem «Ver tudo», sem marca de mão e o clique não abre; longa: marca + «Ver tudo»/«Ver menos» que abre e fecha', () => {
  const proto = El.prototype as unknown as Record<string, unknown>;
  if (!Object.getOwnPropertyDescriptor(proto, 'nextElementSibling')) {
    Object.defineProperty(proto, 'nextElementSibling', { get(this: El) { const f = this.parentNode?.filhos ?? []; return f[f.indexOf(this) + 1] ?? null; } });
    Object.defineProperty(proto, 'previousElementSibling', { get(this: El) { const f = this.parentNode?.filhos ?? []; return f[f.indexOf(this) - 1] ?? null; } });
    proto.insertBefore = function (this: El, e: El, ref: El | null) { const i = ref ? this.filhos.indexOf(ref) : -1; if (i < 0) this.filhos.push(e); else this.filhos.splice(i, 0, e); e.parentNode = this; return e; };
  }
  const c = cena([audio(1), nota(2, 'oi, tudo bem?'), audio(3), nota(4, 'um texto bem comprido '.repeat(20))]);
  c.passar();
  const curta = c.tr(1)! as El & { scrollHeight: number; clientHeight: number }, longa = c.tr(3)! as El & { scrollHeight: number; clientHeight: number };
  curta.scrollHeight = 47; curta.clientHeight = 47; longa.scrollHeight = 120; longa.clientHeight = 47;
  c.passar();
  const botoes = (d: El) => d.parentNode!.filhos.filter((f) => f.hasAttribute('data-wap-tr-mais'));
  const clicar = (d: El) => { for (const f of d.ouvintes.get('click') ?? []) f({ currentTarget: d, target: d }); }; // o navegador põe o currentTarget
  assert.equal(curta.hasAttribute('data-wap-tr-corta'), false, 'curta: sem esmaecer nem cursor de mão');
  assert.equal(botoes(curta).length, 0, 'curta: sem «Ver tudo»');
  clicar(curta); assert.equal(curta.hasAttribute('data-wap-tr-aberta'), false, 'clicar na curta não abre nada');
  assert.equal(longa.hasAttribute('data-wap-tr-corta'), true); assert.equal(botoes(longa).length, 1); assert.equal(botoes(longa)[0]!.textContent, 'Ver tudo');
  clicar(botoes(longa)[0]!); assert.equal(longa.hasAttribute('data-wap-tr-aberta'), true); assert.equal(botoes(longa)[0]!.textContent, 'Ver menos');
  clicar(longa); assert.equal(longa.hasAttribute('data-wap-tr-aberta'), false, 'o clique no texto fecha'); assert.equal(botoes(longa)[0]!.textContent, 'Ver tudo');
  // a transcrição encolheu (outra largura): o botão e a marca saem
  longa.scrollHeight = 47; c.passar(); assert.equal(botoes(longa).length, 0); assert.equal(longa.hasAttribute('data-wap-tr-corta'), false);
});

test('ÁUDIO: o botão de velocidade nativo (1x / 1.5x / 2x) só aparece ENQUANTO TOCA (o ▶ virou ⏸), no lugar da foto; parado, os botões extras seguem escondidos e a foto volta', () => {
  const linhas = CSS_LOTE3.split('\n');
  const toca = 'html[data-dd-wap][data-dd-wa] [data-bubble-name=audio] .skip-context-menu > div:has(> button:first-child [class*=pause])';
  const velo = linhas.find((l) => l.startsWith(`${toca} > button.w-10{`))!;
  assert.ok(velo, 'a regra da pílula de velocidade existe');
  assert.ok(velo.includes('display:grid!important') && velo.includes('grid-column:1') && velo.includes('background:#54656f!important') && velo.includes('border-radius:14px!important'), 'pílula cinza #54656f sobre a bolinha da foto');
  assert.ok(linhas.find((l) => l.startsWith(`${toca} > button.w-10 span{`))!.includes('color:#fff!important'), 'texto branco');
  assert.ok(linhas.find((l) => l.startsWith(`${toca}::before{`))!.includes('opacity:0'), 'a foto some enquanto toca');
  // parado: o esconder dos botões extras (velocidade, mudo, baixar) continua valendo e vem ANTES da regra de tocar
  const esconde = linhas.findIndex((l) => l.includes('.skip-context-menu > div > button:not(:first-child){display:none!important}'));
  assert.ok(esconde >= 0 && esconde < linhas.indexOf(velo));
  // o mudo e o baixar NÃO ganham a mesma regra: só o botão de velocidade (button.w-10)
  assert.ok(!linhas.some((l) => l.startsWith(toca) && !/button\.w-10|::before/.test(l.slice(0, l.indexOf('{')))));
});
