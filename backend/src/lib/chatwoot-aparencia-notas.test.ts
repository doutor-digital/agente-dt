// Nota privada «Etiqueta» + modal da aparência «WhatsApp Web»: lógica pura, CSS escopado e sem rede, o JS sem as construções proibidas e o modal num DOM de mentira.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { CSS_NOTAS, LOGICA_NOTAS_JS, GLUE_NOTAS_JS } = await import('./chatwoot-aparencia-notas.js');

type Anuncio = { titulo: string; campanha: string; conjunto: string } | null;
type LN = { lerAnuncio(t: unknown): Anuncio; textoDoAnuncio(p: unknown): string[]; linkDoAnuncio(h: unknown): string; quemEscreveu(a: unknown, h: unknown): string; passouDeTres(r: unknown, a: unknown): boolean; cliqueAbreNota(i: boolean, s: boolean): boolean };
const L = new Function(LOGICA_NOTAS_JS)() as LN;
const dados = (a: Anuncio) => (a ? { ...a } : a);

test('NOTAS lerAnuncio: só a nota «Veio do anúncio» com título e/ou campanha; título entre «», Campanha e Conjunto na mesma linha', () => {
  const t = 'Veio do anúncio «Dor nas costas? Avaliação» Campanha: Campanha Exemplo · Conjunto: Conjunto Teste 01';
  assert.deepEqual(dados(L.lerAnuncio(t)), { titulo: 'Dor nas costas? Avaliação', campanha: 'Campanha Exemplo', conjunto: 'Conjunto Teste 01' });
  assert.deepEqual(dados(L.lerAnuncio('Veio do anúncio\nCampanha: Exemplo\nConjunto: Grupo A')), { titulo: '', campanha: 'Exemplo', conjunto: 'Grupo A' });
  assert.equal(L.lerAnuncio('Veio do anuncio «Só título»')!.titulo, 'Só título', 'sem acento também');
  assert.equal(L.lerAnuncio('Ligar amanhã para confirmar a consulta'), null, 'nota comum não é anúncio');
  assert.equal(L.lerAnuncio('Veio do anúncio'), null, 'sem título e sem campanha não vira cartão');
  assert.equal(L.lerAnuncio(undefined), null);
});

test('NOTAS texto e link do anúncio: o texto pula o 1º parágrafo, os vazios e os que só têm link; o link só vale fb.me ou facebook.com em https', () => {
  assert.deepEqual([...L.textoDoAnuncio(['Veio do anúncio «X»', '', 'Texto do anúncio, linha 1', 'https://fb.me/abc', '  ', 'https://fb.me/a https://fb.me/b', 'Linha final'])], ['Texto do anúncio, linha 1', 'Linha final']);
  assert.deepEqual([...L.textoDoAnuncio([])], []);
  assert.equal(L.linkDoAnuncio(['https://exemplo.com/x', 'https://fb.me/abc123']), 'https://fb.me/abc123');
  assert.equal(L.linkDoAnuncio(['https://www.facebook.com/ads/library/?id=1']), 'https://www.facebook.com/ads/library/?id=1');
  assert.equal(L.linkDoAnuncio(['http://fb.me/abc', 'https://fb.me.exemplo.com/x', 'javascript:alert(1)']), '', 'só https e só esses dois domínios');
  assert.equal(L.linkDoAnuncio(undefined), '');
});

test('NOTAS quem escreveu, corte de 3 linhas e quando o clique abre o modal', () => {
  assert.equal(L.quemEscreveu('Ana Exemplo', '10:32'), 'Escrita por Ana Exemplo às 10:32');
  assert.equal(L.quemEscreveu('Ana Exemplo', ''), 'Escrita por Ana Exemplo');
  assert.equal(L.quemEscreveu('', '10:32'), 'Escrita às 10:32');
  assert.equal(L.quemEscreveu('  ', null), '');
  assert.equal(L.passouDeTres(100, 63), true); assert.equal(L.passouDeTres(64, 63), false, 'folga de 2 px: arredondamento não conta');
  assert.equal(L.cliqueAbreNota(false, false), true);
  assert.equal(L.cliqueAbreNota(true, false), false, 'link, botão, imagem, vídeo, áudio, campo');
  assert.equal(L.cliqueAbreNota(false, true), false, 'a pessoa estava selecionando texto');
});

const linhas = CSS_NOTAS.split('\n').map((l) => l.trim()).filter(Boolean);
const regra = (t: string) => linhas.filter((l) => l.includes(t));
const NOTA = '.conversation-panel .message-bubble-container .bg-n-solid-amber';

test('NOTAS CSS: toda nota privada é cartão creme com selo «Nota privada · o paciente não vê» no lugar do 🔒, 3 linhas, mão e hover que levanta 1 px', () => {
  const base = regra(`${NOTA}{padding:8px 12px 6px`)[0]!;
  for (const v of ['border:1px solid #f3e2a6!important', 'border-radius:12px!important', 'background:#fff8e1!important']) assert.ok(base.includes(v), v);
  assert.ok(regra(`${NOTA}::after{display:none!important}`)[0], 'sem o rabinho');
  assert.ok(regra('[class*="grid-area:bubble"]{max-width:100%!important;min-width:0!important}')[0], 'no celular (360 px) o cartão cabe na tela: a caixa do balão não passa da largura da conversa');
  assert.ok(regra(`${NOTA} .prose > p:first-child::before{content:none!important}`)[0], 'o 🔒 do modo sai');
  const selo = regra(`${NOTA}::before{content:url("data:image/svg+xml,`)[0]!;
  assert.ok(selo.includes('Nota privada · o paciente não vê') && selo.includes('lucide-lock'), 'selo com cadeado (Lucide embutido)');
  const mao = regra(`${NOTA}{cursor:pointer!important`)[0]!; assert.ok(mao.includes('border-radius:14px!important'));
  assert.ok(regra(`${NOTA}:hover{`).some((l) => l.includes('translateY(-1px)')), 'hover levanta 1 px');
  const prose = regra(`${NOTA} .prose{display:-webkit-box!important`)[0]!; assert.ok(prose.includes('-webkit-line-clamp:3!important') && prose.includes('font-size:14.5px!important'));
  assert.ok(regra(`${NOTA}.dd-nota-corta > .text-xs::before{content:"Ver nota inteira"!important`)[0], '«Ver nota inteira ›» só quando cortou');
  assert.ok(regra(`${NOTA}.dd-nota-corta > .text-xs{display:flex!important`)[0], 'o rodapé (que o modo esconde na nota) volta quando a nota foi cortada, senão o «Ver nota inteira» não aparece');
});

test('NOTAS CSS: a nota «Veio do anúncio» vira selo + chip azul «Anúncio» + título 16 px/700 + setinha', () => {
  const AD = '.conversation-panel .message-bubble-container.dd-ap-anuncio .bg-n-solid-amber';
  const chip = regra(`${AD} > .gap-3.flex.flex-col > .dd-anc > .dd-anc-rot{`)[0]!; assert.ok(chip.includes('background:#e7f0ff!important') && chip.includes('color:#1557c0!important'));
  assert.ok(regra(`.dd-anc-rot::after{content:"Anúncio"!important`)[0]);
  assert.ok(regra('.dd-anc-rot::before{content:""!important')[0]!.includes('lucide-megaphone'));
  const tit = regra(`> .dd-anc > .dd-anc-tit{flex:1 1 auto`)[0]!; assert.ok(tit.includes('font-size:16px!important') && tit.includes('font-weight:700!important'));
  assert.ok(regra('.dd-anc::after{content:""!important')[0]!.includes('lucide-chevron-right'), 'a setinha ›');
});

test('NOTAS CSS: tudo no escopo da aparência, sem barra invertida, só imagens data: (sem rede), escuro e movimento reduzido tratados; o modal tem o seu escopo e o seu escuro', () => {
  assert.ok(!CSS_NOTAS.includes('\\'), 'sem barra invertida');
  assert.ok(!/url\((?!"data:image\/svg\+xml,)/.test(CSS_NOTAS), 'só imagens data: embutidas');
  assert.ok(!/https?:\/\/(?!www\.w3\.org)/.test(CSS_NOTAS.replace(/%3A%2F%2F/g, '')), 'nenhum endereço de rede');
  const fora = linhas.filter((l) => l.includes('{') && !l.startsWith('@keyframes') && !l.startsWith('html[data-dd-wap][data-dd-wa]') && !l.startsWith('@media (prefers-reduced-motion:reduce){html[data-dd-wap][data-dd-wa]'));
  assert.deepEqual(fora, [], 'toda regra no escopo html[data-dd-wap][data-dd-wa]');
  assert.ok(regra('[data-wap-escuro] #app .conversation-panel .message-bubble-container .bg-n-solid-amber{background:#3b3320')[0], 'a nota tem o escuro');
  assert.ok(regra('[data-wap-escuro] #dd-anc-modal .dd-m-caixa{background:#202c33}')[0], 'o modal tem o escuro');
  const reduz = linhas.filter((l) => l.startsWith('@media (prefers-reduced-motion:reduce)'));
  assert.equal(reduz.length, 2); assert.ok(reduz.some((l) => l.includes('.bg-n-solid-amber{transition:none!important}')) && reduz.some((l) => l.includes('animation:none!important')));
  for (const k of ['#dd-anc-modal .dd-m-priv{', '#dd-anc-modal .dd-m-x{', '#dd-anc-modal .dd-m-btn{', '#dd-anc-modal .dd-m-prim{', '#dd-anc-modal .dd-m-quem{', '#dd-anc-modal .dd-m-nota{', '#dd-anc-modal .dd-m-foto{', '#dd-anc-modal .dd-m-dados{', '#dd-anc-modal .dd-m-texto{']) assert.ok(regra(k)[0], k);
});

test('NOTAS JS: só LÊ a tela (nada de rede nem gravação), nunca innerHTML (só textContent e cloneNode), sem observador próprio, o único ouvinte novo é o Esc do modal', () => {
  const j = LOGICA_NOTAS_JS + GLUE_NOTAS_JS;
  for (const proibido of ['MutationObserver', 'setInterval', 'innerHTML', 'insertAdjacentHTML', 'outerHTML', 'eval(', 'fetch(', 'XMLHttpRequest', 'sendBeacon', 'localStorage', 'cwApi', 'dispatch(', 'execCommand', 'import(', '`', '${']) assert.ok(!j.includes(proibido), `proibido: ${proibido}`);
  assert.equal((j.match(/document\.addEventListener\(/g) ?? []).length, 1); assert.ok(j.includes("document.addEventListener('keydown', ntTecla, true)"));
  assert.equal((j.match(/document\.removeEventListener\(/g) ?? []).length, 1);
  assert.ok(j.includes('alvo.cloneNode(true)') && j.includes("rel = 'noopener noreferrer'") && j.includes("a.target = '_blank'"));
  for (const t of ['Nota privada · o paciente não vê', 'Copiar texto', 'Copiado ✓', 'Abrir anúncio', 'Chegou às ', 'Veio do anúncio', 'Texto do anúncio']) assert.ok(j.includes(t), t);
});

// ── o modal num DOM de mentira: abre, mostra o que tem de mostrar e fecha por todos os caminhos ──────────────────────────────────────────
class El {
  filhos: El[] = []; atrs: Record<string, string> = {}; ouvintes: Record<string, Array<(e: unknown) => void>> = {}; pai: El | null = null;
  className = ''; id = ''; type = ''; href = ''; src = ''; alt = ''; target = ''; rel = ''; title = ''; innerText = '';
  private _t = ''; consultas: Record<string, El | El[] | null> = {}; ancestral: Record<string, El | null> = {}; focado = false;
  constructor(public tag: string, public doc: Doc) {}
  get parentNode() { return this.pai; }
  get textContent(): string { return this.filhos.length ? this.filhos.map((f) => f.textContent).join('') : this._t; }
  set textContent(v: string) { this._t = v; this.filhos = []; }
  setAttribute(k: string, v: string) { this.atrs[k] = String(v); }
  getAttribute(k: string) { return k in this.atrs ? this.atrs[k]! : null; }
  removeAttribute(k: string) { delete this.atrs[k]; if (k === 'class') this.className = ''; }
  get classList() { const s = this; return { add: (...c: string[]) => { s.className = [...new Set([...s.className.split(' ').filter(Boolean), ...c])].join(' '); }, remove: (...c: string[]) => { s.className = s.className.split(' ').filter((x) => x && !c.includes(x)).join(' '); }, contains: (c: string) => s.className.split(' ').includes(c), toggle: (c: string, on: boolean) => { if (on) s.classList.add(c); else s.classList.remove(c); } }; }
  appendChild(f: El) { f.pai = this; this.filhos.push(f); return f; }
  removeChild(f: El) { this.filhos = this.filhos.filter((x) => x !== f); f.pai = null; return f; }
  addEventListener(t: string, f: (e: unknown) => void) { (this.ouvintes[t] ??= []).push(f); }
  focus() { this.focado = true; this.doc.activeElement = this; }
  click() { for (const f of this.ouvintes.click ?? []) f({}); }
  querySelector(s: string) { const r = this.consultas[s]; return Array.isArray(r) ? (r[0] ?? null) : (r ?? null); }
  querySelectorAll(s: string) { const r = this.consultas[s]; return Array.isArray(r) ? r : r ? [r] : []; }
  closest(s: string) { return s in this.ancestral ? this.ancestral[s]! : null; }
  cloneNode() { const c = new El(this.tag, this.doc); c.src = this.src; c.className = this.className; c.atrs = { ...this.atrs }; c.filhos = this.filhos.map((f) => f.cloneNode()); c._t = this._t; return c; }
  achar(cls: string): El | null { if (this.className.split(' ').includes(cls)) return this; for (const f of this.filhos) { const r = f.achar(cls); if (r) return r; } return null; }
  todos(): El[] { return [this, ...this.filhos.flatMap((f) => f.todos())]; }
}
class Doc {
  activeElement: El | null = null; body = new El('body', this); ouvintes: Record<string, Array<(e: unknown) => void>> = {};
  createElement(t: string) { return new El(t, this); }
  getElementById(id: string) { return this.body.todos().find((e) => e.id === id) ?? null; }
  addEventListener(t: string, f: (e: unknown) => void) { (this.ouvintes[t] ??= []).push(f); }
  removeEventListener(t: string, f: (e: unknown) => void) { this.ouvintes[t] = (this.ouvintes[t] ?? []).filter((x) => x !== f); }
  querySelectorAll() { return []; }
  documentElement = { getAttribute: () => '1' };
}
function montar() {
  const doc = new Doc();
  const timers: Array<() => void> = [];
  const area = new Function('document', 'window', 'navigator', 'setTimeout', 'clearTimeout', 'visualWap', `var LNT = (function(){${LOGICA_NOTAS_JS}})();${GLUE_NOTAS_JS}; return { ntAbrir: ntAbrir, ntClique: ntClique, limparNotas: limparNotas, ntModal: function(){ return ntModal; } };`);
  const copiados: string[] = [];
  const janela = { getSelection: () => '' };
  const nav = { clipboard: { writeText: (t: string) => { copiados.push(t); return Promise.resolve(); } } };
  const api = area(doc, janela, nav, (f: () => void) => { timers.push(f); return timers.length; }, () => {}, () => true) as { ntAbrir(b: El): boolean; ntClique(a: El): boolean; limparNotas(): void; ntModal(): El | null };
  return { doc, api, timers, copiados, janela };
}
function nota(doc: Doc, texto: string, opcoes: { autor?: string; hora?: string; anuncio?: boolean } = {}) {
  const b = new El('div', doc); b.className = 'right-bubble bg-n-solid-amber';
  const prose = new El('div', doc); prose.className = 'prose'; prose.innerText = texto; prose.textContent = texto;
  const hora = new El('time', doc); hora.atrs['data-dd-hora'] = opcoes.hora ?? '';
  const cont = new El('li', doc); cont.className = 'message-bubble-container';
  const av = new El('img', doc); av.atrs.alt = opcoes.autor ?? '';
  b.consultas = { '.prose': prose, 'time[data-dd-hora]': opcoes.hora ? hora : null, '.dd-anc': null, '.prose > p': [prose], '[class*="size-[72px]"] img': null };
  b.ancestral = { '.message-bubble-container': cont };
  cont.consultas = { '[class*="grid-area:avatar"] img': opcoes.autor ? av : null };
  if (opcoes.anuncio) {
    const anc = new El('div', doc); anc.className = 'dd-anc'; anc.atrs = { 'data-tit': 'Dor nas costas? Avaliação', 'data-camp': 'Campanha Exemplo', 'data-conj': 'Conjunto Teste', 'data-link': 'https://fb.me/abc123' };
    const foto = new El('img', doc); foto.src = 'https://exemplo.invalid/foto.jpg';
    const p1 = new El('p', doc); p1.innerText = 'Veio do anúncio «Dor nas costas? Avaliação»';
    const p2 = new El('p', doc); p2.innerText = 'Texto do anúncio com a explicação.';
    const p3 = new El('p', doc); p3.innerText = 'https://fb.me/abc123';
    b.consultas['.dd-anc'] = anc; b.consultas['[class*="size-[72px]"] img'] = foto; b.consultas['.prose > p'] = [p1, p2, p3];
  }
  return { b, prose };
}

test('NOTAS modal da nota comum: selo, «Escrita por X às HH:MM», a nota clonada, Copiar texto e Fechar; Esc fecha e devolve o foco', () => {
  const { doc, api, timers, copiados } = montar();
  const botao = new El('button', doc); doc.activeElement = botao;
  const { b } = nota(doc, 'Paciente pediu retorno na quinta.', { autor: 'Ana Exemplo', hora: '10:32' });
  assert.equal(api.ntAbrir(b), true);
  const m = doc.getElementById('dd-anc-modal')!; assert.ok(m, 'o modal entrou no corpo da página');
  assert.equal(m.getAttribute('role'), 'dialog'); assert.equal(m.getAttribute('aria-modal'), 'true');
  const txt = m.textContent;
  for (const t of ['Nota privada · o paciente não vê', 'Escrita por Ana Exemplo às 10:32', 'Paciente pediu retorno na quinta.', 'Copiar texto', 'Fechar']) assert.ok(txt.includes(t), t);
  assert.ok(m.achar('dd-m-nota')!.filhos[0]!.className === '', 'a nota é um clone do texto, sem as classes do Chatwoot');
  assert.equal(m.achar('dd-m-x')!.focado, true, 'o foco vai para o ✕ ao abrir');
  assert.equal(doc.ouvintes.keydown?.length, 1, 'um único ouvinte novo: o Esc, só com o modal aberto');
  m.achar('dd-m-btn')!.click(); assert.deepEqual(copiados, ['Paciente pediu retorno na quinta.']);
  doc.ouvintes.keydown![0]!({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  assert.equal(doc.ouvintes.keydown?.length, 0, 'o Esc sai junto com o modal');
  timers.shift()!(); assert.equal(doc.getElementById('dd-anc-modal'), null, 'depois da saída o modal some');
  assert.equal(doc.activeElement, botao, 'o foco volta para onde estava');
});

test('NOTAS nota só com anexo (sem texto): o clique abre o modal com o anexo clonado e sem «Copiar texto»', () => {
  const { doc, api } = montar();
  const { b } = nota(doc, '', { autor: 'Ana Exemplo', hora: '10:32' });
  const anexo = new El('div', doc); const foto = new El('img', doc); foto.src = 'https://exemplo.invalid/anexo.jpg'; anexo.appendChild(foto);
  b.consultas['.prose'] = null; b.consultas[':scope > .gap-3.flex.flex-col'] = anexo;
  assert.equal(api.ntAbrir(b), true);
  const m = doc.getElementById('dd-anc-modal')!; assert.ok(m, 'o modal abriu mesmo sem texto');
  const txt = m.textContent;
  for (const k of ['Nota privada · o paciente não vê', 'Escrita por Ana Exemplo às 10:32', 'Fechar']) assert.ok(txt.includes(k), k);
  assert.ok(!txt.includes('Copiar texto'), 'sem texto, sem botão de copiar');
  assert.ok(m.todos().some((e) => e.tag === 'img' && e.src === 'https://exemplo.invalid/anexo.jpg'), 'o anexo aparece no modal');
});

test('NOTAS modal fecha também pelo fundo, pelo ✕ e pelo botão «Fechar»; sem autor e sem hora não mostra a linha «Escrita»', () => {
  for (const caminho of ['dd-m-fundo', 'dd-m-x', 'fechar']) {
    const { doc, api, timers } = montar();
    const { b } = nota(doc, 'Texto.'); api.ntAbrir(b);
    const m = doc.getElementById('dd-anc-modal')!; assert.equal(m.achar('dd-m-quem'), null);
    const alvo = caminho === 'fechar' ? m.todos().filter((e) => e.className.includes('dd-m-btn') && e.textContent === 'Fechar')[0]! : m.achar(caminho)!;
    alvo.click(); timers.shift()!(); assert.equal(doc.getElementById('dd-anc-modal'), null, caminho);
  }
});

test('NOTAS modal do anúncio: foto, «Veio do anúncio», título, Campanha e Conjunto, o texto sem as linhas só de link e «Abrir anúncio» (fb.me) com noopener', () => {
  const { doc, api } = montar();
  const { b } = nota(doc, '', { anuncio: true, hora: '09:15' }); api.ntAbrir(b);
  const m = doc.getElementById('dd-anc-modal')!; const t = m.textContent;
  for (const k of ['Veio do anúncio', 'Dor nas costas? Avaliação', 'Chegou às 09:15', 'Campanha', 'Campanha Exemplo', 'Conjunto', 'Conjunto Teste', 'Texto do anúncio com a explicação.', 'Fechar', 'Abrir anúncio']) assert.ok(t.includes(k), k);
  assert.ok(!t.includes('https://fb.me/abc123'), 'a linha só de link não entra no texto');
  assert.equal(m.achar('dd-m-foto')!.src, 'https://exemplo.invalid/foto.jpg');
  const a = m.achar('dd-m-prim')!; assert.equal(a.href, 'https://fb.me/abc123'); assert.equal(a.rel, 'noopener noreferrer'); assert.equal(a.target, '_blank');
});

test('NOTAS clique: link/botão/imagem/vídeo/áudio/campo não abre; texto selecionado não abre; clique no texto abre', () => {
  const { doc, api, janela } = montar();
  const comum = new El('span', doc); assert.equal(api.ntClique(comum), true);
  const link = new El('a', doc); link.ancestral = { 'a, button, img, video, audio, input, textarea': link }; assert.equal(api.ntClique(link), false);
  (janela as { getSelection: () => string }).getSelection = () => 'trecho selecionado'; assert.equal(api.ntClique(comum), false);
  (janela as { getSelection: () => string }).getSelection = () => '  '; assert.equal(api.ntClique(comum), true, 'seleção só de espaço não conta');
});

test('NOTAS limparNotas: tira o modal e as marcas; nota fora da conversa não abre', () => {
  const { doc, api } = montar();
  const { b } = nota(doc, 'Texto.'); api.ntAbrir(b); assert.ok(doc.getElementById('dd-anc-modal'));
  api.limparNotas(); assert.equal(doc.getElementById('dd-anc-modal'), null); assert.equal(doc.ouvintes.keydown?.length, 0);
  const solta = new El('div', doc); assert.equal(api.ntAbrir(solta), false);
});
