// «Por que não foi enviada» na tela da conversa: chave por conta, CSS escopado e que falha «aberto», só leitura, e a caixinha num DOM de mentira
// (passar o mouse / tocar no «!» e no ⚠, clicar, Esc, rolar, trocar de conversa, sair do modo).
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { CSS_MOTIVO_FALHA, GLUE_MOTIVO_FALHA_JS, logicaMotivoFalhaJs, motivoFalhaContas } = await import('./chatwoot-motivo-falha.js');

const CHAVE = 'CHATWOOT_MOTIVO_FALHA_CONTAS';

test('chave por conta: ausente = vale nas contas do modo (null); definida = só nessas; vazia = ninguém; lixo é ignorado', () => {
  assert.equal(motivoFalhaContas({}), null);
  assert.deepEqual(motivoFalhaContas({ [CHAVE]: '5, 2,5,abc,0,-1' }), [2, 5]);
  assert.deepEqual(motivoFalhaContas({ [CHAVE]: '' }), []);
  assert.deepEqual(motivoFalhaContas({ [CHAVE]: 'todas' }), []);
  assert.ok(logicaMotivoFalhaJs({}).startsWith('var MF_CONTAS = null;'));
  assert.ok(logicaMotivoFalhaJs({ [CHAVE]: '2,5' }).startsWith('var MF_CONTAS = [2,5];'));
  assert.ok(logicaMotivoFalhaJs({ [CHAVE]: '' }).startsWith('var MF_CONTAS = [];'));
  assert.doesNotThrow(() => new Function(logicaMotivoFalhaJs({})));
});

test('CSS: tudo escopado em html[data-dd-wa][data-dd-mf] (o atributo só entra com o bloco ligado: se o JS falhar, o texto de antes do Chatwoot continua), claro e escuro, sem cor fixa de fundo', () => {
  const regras = CSS_MOTIVO_FALHA.split('\n').filter(Boolean);
  for (const r of regras) assert.ok(r.startsWith('html[data-dd-wa][data-dd-mf]'), r.slice(0, 80));
  assert.ok(regras.some((r) => r.includes('.text-n-ruby-11 .relative.group > div.absolute{display:none!important}')), 'esconde o texto cru em inglês do ⚠');
  assert.ok(regras.some((r) => r.includes('body.dark') && r.includes('--dd-mf-erro:#ff9a95')), 'escuro');
  const caixa = regras.find((r) => r.includes('[data-dd-mf-caixa]{position:fixed'))!;
  assert.ok(caixa.includes('background:var(--dd-wa-lista,#fff)') && caixa.includes('color:var(--dd-wa-texto,'), 'cores pelas variáveis do modo, claro e escuro');
  assert.ok(caixa.includes('width:min(330px,calc(100vw - 16px))') && caixa.includes('max-height:calc(100vh - 16px)'), 'cabe no celular');
  assert.ok(regras.some((r) => r.includes('[data-dd-nao-saiu-pop]{width:300px;background:var(--dd-wa-lista,#fff)')), 'o menu «Reenviar pelo…» acompanha o tema escuro');
  assert.ok(regras.some((r) => r.includes('[data-dd-mf-caixa][hidden]{display:none}')));
});

test('JS: só LÊ a tela (nada de rede nem gravação), sem innerHTML nem observador, ouvintes só na janela e só quando ligado', () => {
  const j = GLUE_MOTIVO_FALHA_JS;
  for (const proibido of ['MutationObserver', 'setInterval', 'innerHTML', 'insertAdjacentHTML', 'outerHTML', 'eval(', 'fetch(', 'XMLHttpRequest', 'sendBeacon', 'localStorage', 'cwApi', 'dispatch(', 'execCommand', 'document.addEventListener', '`', '${', 'preventDefault', 'stopPropagation'])
    assert.ok(!j.includes(proibido), proibido);
  assert.equal((j.match(/window\.addEventListener\(/g) ?? []).length, 5);
  assert.equal((j.match(/window\.removeEventListener\(/g) ?? []).length, 5);
  assert.ok(j.includes('function mfLigado(){') && j.includes('MF_CONTAS === null'), 'a chave por conta');
  assert.ok(!/\.value\s*=/.test(j));
});

// ── o DOM de mentira ───────────────────────────────────────────────────────────────────────────────────────────────────────
type Ev = Record<string, unknown>;
class El {
  filhos: El[] = []; atrs: Record<string, string> = {}; pai: El | null = null; className = ''; hidden = false; type = ''; isConnected = true;
  style: Record<string, string> = {}; ancestral: Record<string, El | null> = {}; consultas: Record<string, El | null> = {}; ouvintes: Record<string, Array<(e: Ev) => void>> = {};
  private _t = ''; offsetWidth = 330; offsetHeight = 220; rect = { left: 600, right: 630, top: 400, bottom: 430 };
  constructor(public tag: string) {}
  get parentNode() { return this.pai; }
  get firstChild() { return this.filhos[0] ?? null; }
  get textContent(): string { return this.filhos.length ? this.filhos.map((f) => f.textContent).join('') : this._t; }
  set textContent(v: string) { this._t = v; this.filhos = []; }
  setAttribute(k: string, v: string) { this.atrs[k] = String(v); }
  getAttribute(k: string) { return k in this.atrs ? this.atrs[k]! : null; }
  hasAttribute(k: string) { return k in this.atrs; }
  removeAttribute(k: string) { delete this.atrs[k]; }
  appendChild(f: El) { f.pai = this; this.filhos.push(f); return f; }
  removeChild(f: El) { this.filhos = this.filhos.filter((x) => x !== f); f.pai = null; return f; }
  contains(o: unknown): boolean { return o === this || this.filhos.some((f) => f.contains(o)); }
  getBoundingClientRect() { return this.rect; }
  closest(s: string) { return s in this.ancestral ? this.ancestral[s]! : null; }
  querySelector(s: string): El | null { if (s in this.consultas) return this.consultas[s]!; if (s === 'code') return this.achar('code'); return null; }
  achar(tag: string): El | null { if (this.tag === tag) return this; for (const f of this.filhos) { const r = f.achar(tag); if (r) return r; } return null; }
  todos(): El[] { return [this, ...this.filhos.flatMap((f) => f.todos())]; }
}
function montar(opcoes: { contas?: string; ligado?: boolean; store?: boolean } = {}) {
  const html = new El('html'); const body = new El('body');
  const doc = {
    documentElement: html, body,
    createElement: (t: string) => new El(t),
    createTextNode: (t: string) => { const e = new El('#text'); e.textContent = t; return e; },
  };
  const ouv: Record<string, Array<(e: Ev) => void>> = {};
  const janela = {
    innerWidth: 1440, innerHeight: 900,
    addEventListener: (t: string, f: (e: Ev) => void) => void (ouv[t] ??= []).push(f),
    removeEventListener: (t: string, f: (e: Ev) => void) => void (ouv[t] = (ouv[t] ?? []).filter((x) => x !== f)),
  };
  const copiados: string[] = []; const timers: Array<{ f: () => void; vivo: boolean }> = [];
  const estado = { ligado: opcoes.ligado ?? true, conta: 1 as number | null, chat: { id: 7, messages: [] as Array<Record<string, unknown>> } as { id: number; messages: Array<Record<string, unknown>> } | null };
  const nav = { clipboard: { writeText: (t: string) => { copiados.push(t); return Promise.resolve(); } } };
  const chave = opcoes.contas === undefined ? {} : { [CHAVE]: opcoes.contas };
  const codigo = logicaMotivoFalhaJs(chave) + '; return { atualizar: atualizarMotivoFalha, limpar: limparMotivoFalha, bloco: mfBlocoMenu, caixa: function(){ return mfCaixa; } };';
  const api = new Function('document', 'window', 'navigator', 'setTimeout', 'clearTimeout', 'contaDaUrl', 'ligado', 'conversa', 'txt', codigo)(
    doc, janela, nav, (f: () => void) => { timers.push({ f, vivo: true }); return timers.length; }, (id: number) => { if (timers[id - 1]) timers[id - 1]!.vivo = false; }, () => estado.conta, () => estado.ligado, () => (opcoes.store === false ? null : estado.chat), (e: El) => e.textContent.trim(),
  ) as { atualizar(): void; limpar(): void; bloco(c: El): El | null; caixa(): El | null };
  const disparar = (tipo: string, ev: Ev) => (ouv[tipo] ?? []).forEach((f) => f(ev));
  /** deixa o tempo passar: roda o que está agendado e ainda não foi cancelado */
  const correr = () => { for (const t of timers.splice(0)) if (t.vivo) t.f(); };
  return { html, body, janela, ouv, api, estado, copiados, timers, disparar, correr };
}
/** Uma mensagem que falhou: contêiner + «!» (+ ⚠ do Chatwoot). `erro` vai para a loja e, se `soDom`, só para o texto cru do ⚠. */
function mensagem(m: ReturnType<typeof montar>, id: number, erro: string | null, o: { soDom?: boolean; semFalha?: boolean } = {}) {
  const c = new El('li'); c.className = 'message-bubble-container'; c.atrs['data-message-id'] = String(id);
  const bolha = new El('span'); bolha.atrs['data-dd-nao-saiu-bolha'] = '1'; bolha.ancestral = { '[data-dd-nao-saiu-bolha]': bolha, '.message-bubble-container': c }; c.appendChild(bolha);
  const tri = new El('div'); tri.className = 'relative group'; tri.ancestral = { '.message-bubble-container .text-n-ruby-11 .relative.group': tri, '.message-bubble-container': c }; c.appendChild(tri);
  const cru = new El('div'); cru.className = 'absolute'; cru.textContent = erro ?? ''; tri.appendChild(cru);
  c.consultas['.text-n-ruby-11 .relative.group > div.absolute'] = erro !== null && o.soDom ? cru : null;
  (m.estado.chat as { messages: Array<Record<string, unknown>> }).messages.push({ id, message_type: 1, status: o.semFalha ? 'sent' : 3, content_attributes: erro !== null && !o.soDom ? { external_error: erro } : {} });
  return { c, bolha, tri, interno: new El('span') };
}
const sobre = (m: ReturnType<typeof montar>, alvo: El, de?: El) => m.disparar('mouseover', { target: alvo, relatedTarget: de ?? null });
const saiu = (m: ReturnType<typeof montar>, alvo: El, para?: El) => m.disparar('mouseout', { target: alvo, relatedTarget: para ?? null });
const clicar = (m: ReturnType<typeof montar>, alvo: El) => m.disparar('click', { target: alvo });
const ERRO = "130472: User's number is part of an experiment";

test('liga na passada: marca o <html>, entra com os 5 ouvintes da janela (nenhum no document) e sai limpo quando o modo desliga', () => {
  const m = montar(); assert.equal(Object.keys(m.ouv).length, 0, 'nada antes da 1ª passada');
  m.api.atualizar();
  assert.equal(m.html.getAttribute('data-dd-mf'), '1');
  assert.deepEqual(Object.keys(m.ouv).sort(), ['click', 'keydown', 'mouseout', 'mouseover', 'scroll']);
  m.api.atualizar(); assert.equal(m.ouv.click!.length, 1, 'não duplica a cada passada');
  m.estado.ligado = false; m.api.atualizar();
  assert.equal(m.html.hasAttribute('data-dd-mf'), false); assert.ok(Object.values(m.ouv).every((l) => l.length === 0));
});

test('chave por conta: conta fora da lista não liga nada; modo desligado também não', () => {
  const fora = montar({ contas: '2,5' }); fora.api.atualizar();
  assert.equal(fora.html.hasAttribute('data-dd-mf'), false); assert.equal(Object.keys(fora.ouv).length, 0);
  const dentro = montar({ contas: '1,5' }); dentro.api.atualizar(); assert.equal(dentro.html.getAttribute('data-dd-mf'), '1');
  const vazia = montar({ contas: '' }); vazia.api.atualizar(); assert.equal(vazia.html.hasAttribute('data-dd-mf'), false);
  const semModo = montar({ ligado: false }); semModo.api.atualizar(); assert.equal(semModo.html.hasAttribute('data-dd-mf'), false);
});

test('mouse em cima do «!»: abre a caixinha com Motivo, O que fazer e o código original; tirar o mouse fecha; a caixa nasce dentro da tela', () => {
  const m = montar(); m.api.atualizar();
  const { bolha } = mensagem(m, 63115, ERRO);
  sobre(m, bolha);
  const cx = m.api.caixa()!; assert.ok(cx && !cx.hidden && cx.pai === m.body);
  const t = cx.textContent;
  for (const k of ['Por que não foi enviada', 'Motivo', 'grupo de teste', 'O que fazer', 'Tentar de novo dá o mesmo erro', "130472 · User's number is part of an experiment", 'Copiar']) assert.ok(t.includes(k), k);
  assert.equal(cx.getAttribute('role'), 'dialog');
  const x = parseFloat(cx.style.left!), y = parseFloat(cx.style.top!);
  assert.ok(x >= 8 && x + 330 <= 1440 - 8 && y >= 8 && y + 220 <= 900 - 8, `${x},${y}`);
  saiu(m, bolha); assert.equal(cx.hidden, false, 'sai com atraso de 250 ms: dá tempo de o mouse chegar na caixa');
  m.correr(); assert.equal(cx.hidden, true);
});

test('mouse em cima do ⚠ do Chatwoot abre a MESMA caixinha; ao entrar na própria caixa ela não fecha', () => {
  const m = montar(); m.api.atualizar();
  const { tri } = mensagem(m, 1, '(#131000) Something went wrong');
  sobre(m, tri); const cx = m.api.caixa()!; assert.ok(!cx.hidden); assert.ok(cx.textContent.includes('131000 · Something went wrong'));
  saiu(m, tri, cx); assert.equal(cx.hidden, false, 'indo para a caixa, fica');
  saiu(m, tri, new El('div')); m.correr(); assert.equal(cx.hidden, true);
  sobre(m, tri); saiu(m, tri, new El('div')); sobre(m, tri); m.correr(); assert.equal(cx.hidden, false, 'voltou ao ícone dentro do atraso: cancela o fechamento');
  saiu(m, tri, new El('div')); sobre(m, cx.achar('h3')!); m.correr(); assert.equal(cx.hidden, false, 'entrou na caixa (atravessando a folga): fica');
});

test('sem mouse (celular, «any-hover: none»): passar o «dedo» não abre a caixa; o toque no ⚠ abre e fixa, e o toque no «!» deixa para o menu', () => {
  const m = montar(); (m.janela as unknown as { matchMedia: (q: string) => { matches: boolean } }).matchMedia = (q) => ({ matches: q === '(any-hover: none)' });
  m.api.atualizar(); const { tri, bolha } = mensagem(m, 1, ERRO);
  sobre(m, tri); sobre(m, bolha); assert.equal(m.api.caixa(), null, 'nenhum hover');
  clicar(m, tri); assert.equal(m.api.caixa()!.hidden, false); clicar(m, bolha); assert.equal(m.api.caixa()!.hidden, true);
  const comMouse = montar(); (comMouse.janela as unknown as { matchMedia: (q: string) => { matches: boolean } }).matchMedia = () => ({ matches: false });
  comMouse.api.atualizar(); const x = mensagem(comMouse, 1, ERRO); sobre(comMouse, x.tri); assert.equal(comMouse.api.caixa()!.hidden, false, 'com mouse o hover abre');
});

test('a caixa nunca cobre o próprio ícone (em cima, senão embaixo, senão ao lado) e, sem estar fixa, fecha quando o mouse sai DELA para qualquer outro lugar', () => {
  const caso = (top: number, bottom: number, altura: number) => {
    const m = montar(); m.api.atualizar(); const { tri } = mensagem(m, 1, ERRO);
    tri.rect = { left: 1300, right: 1330, top, bottom };
    sobre(m, tri); const cx = m.api.caixa()!; cx.offsetHeight = altura; sobre(m, new El('p')); saiu(m, tri); m.correr(); sobre(m, tri);
    const x = parseFloat(cx.style.left!), y = parseFloat(cx.style.top!);
    return { m, cx, tri, x, y, cobre: x < 1330 && x + 330 > 1300 && y < bottom && y + altura > top };
  };
  const em = caso(400, 430, 220); assert.equal(em.cobre, false); assert.ok(em.y + 220 <= 400, 'em cima');
  const emb = caso(60, 90, 220); assert.equal(emb.cobre, false); assert.ok(emb.y >= 90, 'embaixo');
  const ao = caso(400, 430, 860); assert.equal(ao.cobre, false); assert.ok(ao.x + 330 <= 1300, 'ao lado');
  // saiu da caixa para fora: fecha; da caixa de volta para o ícone: fica
  const { m, cx, tri } = em;
  m.disparar('mouseout', { target: cx.achar('h3')!, relatedTarget: new El('div') }); m.correr(); assert.equal(cx.hidden, true, 'fechou ao sair da caixa');
  sobre(m, tri); assert.equal(cx.hidden, false);
  m.disparar('mouseout', { target: cx.achar('h3')!, relatedTarget: tri }); assert.equal(cx.hidden, false, 'de volta ao ícone: fica');
});

test('toque/clique no ⚠ fixa a caixinha (o mouse saindo não fecha); clicar de novo no ⚠, fora, Esc ou rolar fecham', () => {
  const m = montar(); m.api.atualizar();
  const { tri } = mensagem(m, 1, ERRO);
  clicar(m, tri); const cx = m.api.caixa()!; assert.equal(cx.hidden, false);
  saiu(m, tri, new El('div')); assert.equal(cx.hidden, false, 'fixa');
  clicar(m, tri); assert.equal(cx.hidden, true, '2º clique no ⚠ fecha');
  clicar(m, tri); assert.equal(cx.hidden, false); clicar(m, new El('p')); assert.equal(cx.hidden, true, 'clique fora');
  clicar(m, tri); m.disparar('keydown', { key: 'Enter' }); assert.equal(cx.hidden, false); m.disparar('keydown', { key: 'Escape' }); assert.equal(cx.hidden, true, 'Esc');
  clicar(m, tri); m.disparar('scroll', { target: cx.achar('ul')! }); assert.equal(cx.hidden, false, 'rolar DENTRO da caixa (celular) não fecha'); m.disparar('scroll', { target: new El('div') }); assert.equal(cx.hidden, true, 'rolar a conversa fecha');
  clicar(m, tri); clicar(m, cx.achar('h3')!); assert.equal(cx.hidden, false, 'clicar DENTRO da caixa não fecha');
});

test('clique no «!»: a caixinha sai do caminho e o menu «Reenviar pelo…» (do modo) abre com o motivo dentro', () => {
  const m = montar(); m.api.atualizar();
  const { bolha, c } = mensagem(m, 63115, ERRO);
  sobre(m, bolha); const cx = m.api.caixa()!; assert.equal(cx.hidden, false);
  clicar(m, bolha); assert.equal(cx.hidden, true, 'o menu do «!» assume');
  const b = m.api.bloco(c)!; assert.equal(b.getAttribute('data-dd-mf-motivo'), '1');
  const t = b.textContent; for (const k of ['Motivo', 'grupo de teste', 'O que fazer', 'Tentar de novo dá o mesmo erro', "130472 · User's number is part of an experiment"]) assert.ok(t.includes(k), k);
  assert.ok(b.todos().every((e) => e.tag !== 'button'), 'o bloco do menu não tem botão: o único botão do menu continua sendo o «Reenviar pelo»');
});

test('«Copiar» leva o código + o texto original (para o suporte) e confirma por 1,2 s', () => {
  const m = montar(); m.api.atualizar();
  const { tri } = mensagem(m, 1, ERRO); clicar(m, tri);
  const bt = m.api.caixa()!.todos().find((e) => e.tag === 'button')!;
  bt.ancestral['[data-dd-mf-copiar]'] = bt; clicar(m, bt);
  assert.deepEqual(m.copiados, ["130472 · User's number is part of an experiment"]);
  assert.equal(bt.textContent, 'Copiado'); m.correr(); assert.equal(bt.textContent, 'Copiar');
  assert.equal(m.api.caixa()!.hidden, false, 'copiar não fecha');
});

test('sem a loja do Vue lê o texto cru do próprio ⚠ do Chatwoot; sem nenhum erro mostra «não confirmou… e não mandou o motivo»', () => {
  const m = montar({ store: false }); m.api.atualizar();
  const a = mensagem(m, 1, "(#131047) Re-engagement message", { soDom: true });
  sobre(m, a.tri); assert.ok(m.api.caixa()!.textContent.includes('mais de 24 horas'));
  const m2 = montar(); m2.api.atualizar(); const s = mensagem(m2, 2, null);
  sobre(m2, s.tri); assert.ok(m2.api.caixa()!.textContent.includes('não mandou o motivo') && m2.api.caixa()!.textContent.includes('sem código'));
});

test('o «!» de uma mensagem que NÃO falhou (só sem confirmação de entrega): «ainda sem confirmação», sem mandar reenviar', () => {
  const m = montar(); m.api.atualizar(); const { c } = mensagem(m, 5, null, { semFalha: true });
  const t = m.api.bloco(c)!.textContent;
  assert.ok(t.includes('ainda não confirmou a entrega') && t.includes('não mandar duas vezes') && !t.includes('Tente de novo'), t);
});

test('content_attributes como texto JSON (guardado duas vezes pelo Chatwoot) também é lido; texto de erro nunca vira HTML', () => {
  const m = montar(); m.api.atualizar();
  const { tri } = mensagem(m, 1, null);
  m.estado.chat!.messages[0]!.content_attributes = JSON.stringify({ external_error: '(#131026) Message undeliverable' });
  sobre(m, tri); assert.ok(m.api.caixa()!.textContent.includes('não conseguiu entregar'));
  m.estado.chat!.messages[0]!.content_attributes = { external_error: '<img src=x onerror=alert(1)>' };
  saiu(m, tri); m.correr(); sobre(m, tri);
  const cx = m.api.caixa()!; assert.ok(cx.textContent.includes('<img src=x onerror=alert(1)>'), 'aparece como TEXTO');
  assert.ok(cx.todos().every((e) => e.tag !== 'img'), 'e nunca como elemento');
});

test('trocou de conversa (a mensagem saiu da tela): a caixinha fecha na passada; sair do modo remove a caixa do corpo', () => {
  const m = montar(); m.api.atualizar();
  const { tri } = mensagem(m, 1, ERRO); clicar(m, tri); const cx = m.api.caixa()!; assert.equal(cx.hidden, false);
  tri.isConnected = false; m.api.atualizar(); assert.equal(cx.hidden, true);
  clicar(m, new El('p')); sobre(m, tri); assert.equal(cx.hidden, false);
  m.estado.ligado = false; m.api.atualizar(); assert.equal(cx.pai, null, 'a caixa sai do <body>'); assert.equal(m.api.caixa(), null);
});

test('desligado, nada dispara: mouse e clique no «!» não abrem caixa, e o bloco do menu não entra', () => {
  const m = montar(); m.api.atualizar(); const { bolha, c } = mensagem(m, 1, ERRO);
  m.estado.ligado = false; sobre(m, bolha); assert.equal(m.api.caixa(), null); clicar(m, bolha);
  assert.equal(m.api.bloco(c), null);
  const m2 = montar(); const r = mensagem(m2, 1, ERRO); assert.equal(m2.api.bloco(r.c), null, 'antes da 1ª passada (sem data-dd-mf) o menu fica como sempre foi');
});

test('um erro dentro do bloco nunca sobe: loja que lança, elemento estranho e evento sem alvo', () => {
  const m = montar(); m.api.atualizar(); const { tri } = mensagem(m, 1, ERRO);
  (m.estado as { chat: unknown }).chat = { get messages(): never { throw new Error('boom'); } };
  assert.doesNotThrow(() => sobre(m, tri));
  assert.doesNotThrow(() => { m.disparar('mouseover', {}); m.disparar('mouseout', {}); m.disparar('click', {}); m.disparar('keydown', {}); });
  assert.ok(m.api.caixa()!.textContent.includes('Por que não foi enviada'), 'mesmo com a loja quebrada a caixinha abre (com o que o DOM tem)');
});
