// Lote 4 da aparência «WhatsApp Web» (chips, mídia/galeria, pesquisa, menus enxutos, arrastar, tema escuro): funções puras, CSS escopado,
// o JS gerado sem as construções proibidas no modo e a limpeza ao voltar a «Atual».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { CSS_LOTE4, LOGICA_LOTE4_JS } = await import('./chatwoot-aparencia-lote4.js');
const { GLUE_LOTE4_JS } = await import('./chatwoot-aparencia-lote4-dom.js');
const { modoWhatsappJs } = await import('./chatwoot-modo-whatsapp.js');

type Anexo = { file_type?: string; extension?: string; data_url?: string; message_id?: number; sender?: { type?: string; name?: string; contact_type?: string } };
type Msg = { id: number; private?: boolean; message_type?: number; content?: string; created_at?: number; attachments?: Array<{ file_type: string }> };
const L = new Function(`return (function(){${LOGICA_LOTE4_JS}})()`)() as {
  semAcento(s: string): string; marcasDaConversa(c: unknown): { nl: boolean; esp: boolean; sof: boolean }; trocaArquivada(t: string): string; tituloComContagem(t: string, n: number): string;
  posSeparador(e: number, n: number): number; textoNaoLidas(n: number): string; rotuloMenu(t: string): { acao: string; texto: string }; ehResponder(t: string): boolean; ehAtalho(t: string): boolean;
  direcaoDoToque(dx: number, dy: number): string; deslocamento(dx: number): number; opacidadeIcone(dx: number): number; respondeAoSoltar(dx: number): boolean;
  extDe(a: Anexo): string; indicesDoCartao(l: Anexo[]): number[]; mesRotulo(ts: number, agora: number): string; diaRotulo(ts: number, agora: number): string; horaDe(ts: number): string; kbTexto(n: number): string;
  quemDe(a: Anexo): string; agrupar(l: unknown[], f: (x: never) => string): Array<{ k: string; ids: number[] }>; transcricaoDe(m: Msg[], id: number): string;
  linksDe(m: Msg[]): Array<{ url: string; quem: string }>; contagemAbas(l: Anexo[], links: unknown[]): { m: number; a: number; d: number; l: number };
  acharPosicoes(t: string, q: string): number[]; volta(i: number, n: number): number; rotuloVisor(i: number, n: number): string; rotuloAchado(i: number, n: number, tem: boolean): string;
};

test('LOTE 4 chips e não lidas: o que cada chip conta, a troca para «Arquivadas», o título da aba e o separador', () => {
  assert.deepEqual(L.marcasDaConversa({ unread_count: 2, labels: ['sofia-atendendo'], last_non_activity_message: { message_type: 0, private: false } }), { nl: true, esp: true, sof: true });
  assert.deepEqual(L.marcasDaConversa({ unread_count: 0, labels: [], last_non_activity_message: { message_type: 1 } }), { nl: false, esp: false, sof: false });
  assert.deepEqual(L.marcasDaConversa({ last_non_activity_message: { message_type: 0, private: true } }), { nl: false, esp: false, sof: false }, 'nota privada do paciente não é «esperando»');
  assert.deepEqual(L.marcasDaConversa(null), { nl: false, esp: false, sof: false });
  assert.equal(L.trocaArquivada('Resolvidas'), 'Arquivadas'); assert.equal(L.trocaArquivada(' Resolvido '), 'Arquivado'); assert.equal(L.trocaArquivada('Abertas'), '');
  assert.equal(L.tituloComContagem('Conversas', 3), '(3) Conversas'); assert.equal(L.tituloComContagem('(3) Conversas', 5), '(5) Conversas', 'nunca empilha');
  assert.equal(L.tituloComContagem('(3) Conversas', 0), 'Conversas');
  assert.equal(L.posSeparador(10, 3), 7); assert.equal(L.posSeparador(2, 5), -1, 'mais não lidas que mensagens carregadas: sem como saber'); assert.equal(L.posSeparador(5, 0), -1);
  assert.equal(L.textoNaoLidas(1), '1 mensagem não lida'); assert.equal(L.textoNaoLidas(4), '4 mensagens não lidas');
});

test('LOTE 4 menus e gestos: só esconde o que está na lista; «Responder» e «/atalho» são reconhecidos; arrastar só para a direita e só na horizontal', () => {
  assert.equal(L.rotuloMenu('Excluir conversa').acao, 'ocultar'); assert.equal(L.rotuloMenu('Copiar link para a mensagem').acao, 'ocultar'); assert.equal(L.rotuloMenu('Excluir').acao, 'ocultar');
  assert.deepEqual(L.rotuloMenu('Marcar como resolvida'), { acao: 'renomear', texto: 'Arquivar conversa' });
  assert.deepEqual(L.rotuloMenu('Atribuir Agente'), { acao: 'renomear', texto: 'Passar para outra atendente' });
  assert.deepEqual(L.rotuloMenu('Copiar'), { acao: '', texto: '' }, 'o que não está na lista fica como está'); assert.deepEqual(L.rotuloMenu(''), { acao: '', texto: '' });
  assert.equal(L.ehResponder('Responder'), true); assert.equal(L.ehResponder(' Responder mensagem '), true); assert.equal(L.ehResponder('Responder a todos'), false);
  assert.equal(L.ehAtalho('/preco'), true); assert.equal(L.ehAtalho(' /oi-1'), true); assert.equal(L.ehAtalho('preco'), false); assert.equal(L.ehAtalho('/'), false);
  assert.equal(L.direcaoDoToque(3, 2), ''); assert.equal(L.direcaoDoToque(30, 5), 'h'); assert.equal(L.direcaoDoToque(-30, 5), 'v', 'para a esquerda não é responder'); assert.equal(L.direcaoDoToque(10, 30), 'v');
  assert.equal(L.deslocamento(-20), 0); assert.equal(L.deslocamento(500), 90); assert.equal(L.opacidadeIcone(30), 0.5); assert.equal(L.opacidadeIcone(90), 1);
  assert.equal(L.respondeAoSoltar(59), false); assert.equal(L.respondeAoSoltar(60), true);
});

test('LOTE 4 mídia: tipos, cartão da tela do contato, rótulos de mês e dia, tamanho, remetente, grupos e abas', () => {
  const img: Anexo = { file_type: 'image' }, vid: Anexo = { file_type: 'video' }, aud: Anexo = { file_type: 'audio' }, pdf: Anexo = { file_type: 'file', data_url: 'https://x/y/laudo.pdf?a=1' };
  assert.deepEqual(L.indicesDoCartao([img, aud, pdf, vid, img, img, img]), [0, 3, 4, 5], 'fotos/vídeos primeiro, no máximo 4');
  assert.deepEqual(L.indicesDoCartao([img, pdf]), [0, 1]); assert.deepEqual(L.indicesDoCartao([aud, aud]), [0, 1], 'só áudio na conversa: mostra os áudios'); assert.deepEqual(L.indicesDoCartao([]), []);
  assert.equal(L.extDe(pdf), 'PDF'); assert.equal(L.extDe({ extension: 'docx' }), 'DOCX'); assert.equal(L.extDe({}), 'DOC');
  const agora = new Date(2026, 11, 8, 15, 0, 0).getTime();
  const ts = (a: number, m: number, d: number) => new Date(a, m, d, 10, 5).getTime() / 1000;
  assert.equal(L.mesRotulo(ts(2026, 11, 2), agora), 'Este mês'); assert.equal(L.mesRotulo(ts(2026, 9, 20), agora), 'Outubro'); assert.equal(L.mesRotulo(ts(2025, 2, 1), agora), 'Março de 2025');
  assert.equal(L.diaRotulo(ts(2026, 11, 8), agora), 'Hoje'); assert.equal(L.diaRotulo(ts(2026, 11, 7), agora), 'Ontem'); assert.equal(L.diaRotulo(ts(2026, 10, 30), agora), 'sáb 30/11'.replace('sáb', ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'][new Date(2026, 10, 30).getDay()]));
  assert.equal(L.horaDe(ts(2026, 11, 8)), '10:05');
  assert.equal(L.kbTexto(0), ''); assert.equal(L.kbTexto(100), '1 kB'); assert.equal(L.kbTexto(2048), '2 kB'); assert.equal(L.kbTexto(1572864), '1,5 MB');
  assert.equal(L.quemDe({ sender: { type: 'contact' } }), 'Paciente'); assert.equal(L.quemDe({ sender: { name: 'Ana Souza' } }), 'Ana'); assert.equal(L.quemDe({}), 'Clínica');
  assert.deepEqual(L.agrupar(['a', 'a', 'b', 'a'], (x) => String(x)), [{ k: 'a', ids: [0, 1] }, { k: 'b', ids: [2] }, { k: 'a', ids: [3] }]);
  assert.deepEqual(L.contagemAbas([img, vid, aud, pdf, pdf], [1, 2, 3]), { m: 2, a: 1, d: 2, l: 3 });
});

test('LOTE 4 transcrição na galeria: áudio A, áudio B, nota A, nota B — cada áudio recebe a SUA; na dúvida, vazio (nunca a de outro)', () => {
  const aud = (id: number): Msg => ({ id, message_type: 0, attachments: [{ file_type: 'audio' }] });
  const nota = (id: number, t: string): Msg => ({ id, message_type: 1, private: true, content: `🎙️ Transcrição do áudio:\n«${t}»` });
  const txt = (id: number, t: string): Msg => ({ id, message_type: 0, content: t });
  const dois = [aud(1), aud(2), nota(3, 'primeiro'), nota(4, 'segundo às 14:30')];
  assert.equal(L.transcricaoDe(dois, 1), 'primeiro'); assert.equal(L.transcricaoDe(dois, 2), 'segundo às 14:30', 'a hora falada fica inteira');
  const inter = [aud(1), nota(2, 'um'), aud(3), nota(4, 'dois')];
  assert.equal(L.transcricaoDe(inter, 1), 'um'); assert.equal(L.transcricaoDe(inter, 3), 'dois');
  const falta = [aud(1), aud(2), nota(3, 'de qual?')];
  assert.equal(L.transcricaoDe(falta, 1), ''); assert.equal(L.transcricaoDe(falta, 2), '', 'sobrou áudio sem nota: ninguém recebe');
  assert.equal(L.transcricaoDe([aud(1), txt(2, 'oi'), nota(3, 'x')], 1), '', 'outra mensagem no meio quebra');
  assert.equal(L.transcricaoDe([nota(1, 'antiga'), aud(2), nota(3, 'minha')], 2), 'minha', 'nota de áudio mais antigo só fica de fora');
  assert.equal(L.transcricaoDe([aud(1), { id: 2, message_type: 2, content: 'atividade' }, nota(3, 'ok')], 1), 'ok', 'atividade do sistema não quebra');
  assert.equal(L.transcricaoDe([txt(1, 'Transcrição do áudio: «oi»')], 1), '', 'mensagem do paciente com as mesmas palavras não é transcrição');
  assert.equal(L.transcricaoDe(dois, 99), '');
  const doCliente: Msg = { id: 2, message_type: 1, attachments: [{ file_type: 'audio' }] };
  assert.equal(L.transcricaoDe([aud(1), doCliente, nota(3, 'do paciente')], 1), 'do paciente', 'o áudio da clínica (sem nota) não estraga o casamento');
  assert.equal(L.transcricaoDe([aud(1), doCliente, nota(3, 'do paciente')], 2), '', 'e ele mesmo não recebe texto');
});

test('LOTE 4 links, pesquisa e navegação: links do mais novo ao mais antigo (sem pontuação, sem nota privada); busca sem acento e sem diferença de caixa; setas dão a volta', () => {
  const ms: Msg[] = [{ id: 1, message_type: 0, content: 'veja https://a.com/x, e http://b.org.', created_at: 1 }, { id: 2, message_type: 1, content: 'ok https://c.net/y', created_at: 2 }, { id: 3, message_type: 1, private: true, content: 'https://interno.com', created_at: 3 }];
  assert.deepEqual(L.linksDe(ms).map((l) => [l.url, l.quem]), [['https://c.net/y', 'Clínica'], ['http://b.org', 'Paciente'], ['https://a.com/x', 'Paciente']]);
  assert.deepEqual(L.acharPosicoes('Consulta de AVALIAÇÃO e avaliacao', 'avaliação'), [12, 24]); assert.deepEqual(L.acharPosicoes('abc', ''), []); assert.deepEqual(L.acharPosicoes('aaaa', 'aa'), [0, 2]);
  assert.equal(L.semAcento('Ação'), 'acao');
  assert.equal(L.volta(-1, 5), 4); assert.equal(L.volta(5, 5), 0); assert.equal(L.volta(2, 0), -1);
  assert.equal(L.rotuloVisor(0, 3), '1 de 3'); assert.equal(L.rotuloVisor(0, 1), '', 'foto única: sem contador');
  assert.equal(L.rotuloAchado(1, 4, true), '2 de 4'); assert.equal(L.rotuloAchado(0, 0, true), 'nada'); assert.equal(L.rotuloAchado(0, 0, false), '');
});

// separa os seletores pela vírgula de FORA dos parênteses (:is(a,b) é um seletor só)
const topo = (sel: string) => { const out: string[] = []; let n = 0, ini = 0; for (let i = 0; i < sel.length; i++) { const c = sel[i]; if (c === '(') n++; else if (c === ')') n--; else if (c === ',' && n === 0) { out.push(sel.slice(ini, i).trim()); ini = i + 1; } } out.push(sel.slice(ini).trim()); return out.filter(Boolean); };

test('LOTE 4 CSS: tudo escopado em html[data-dd-wap][data-dd-wa] (o escuro também), sem barra invertida, só imagens data: embutidas e a Highlight API', () => {
  const P = 'html[data-dd-wap][data-dd-wa]';
  assert.ok(!CSS_LOTE4.includes('\\'), 'sem barra invertida (derruba a regra no template literal)');
  assert.ok(!/url\((?!"data:image\/svg\+xml,)/.test(CSS_LOTE4), 'só imagens data: embutidas');
  const linhas = CSS_LOTE4.split('\n').filter((l) => l && !l.startsWith('/*') && l !== '}' && !/^@media[^{]*\{$/.test(l));
  assert.ok(linhas.length > 100, 'o lote inteiro está aqui');
  for (const l of linhas) {
    const corpoMedia = /^@media[^{]*\{ (.*) \}$/.exec(l);
    const regra = corpoMedia ? corpoMedia[1]! : l;
    // cada regra da linha: seletores antes de cada «{»
    for (const bloco of regra.split('}').filter((x) => x.trim())) for (const s of topo(bloco.slice(0, bloco.indexOf('{')))) assert.ok(s.startsWith(P) || /^::highlight\(/.test(s), `fora do escopo: ${s.slice(0, 100)}`);
  }
  assert.ok(CSS_LOTE4.includes('::highlight(wap-achou)') && CSS_LOTE4.includes('::highlight(wap-atual)'), 'destaque da pesquisa pela CSS Custom Highlight API');
  assert.ok(CSS_LOTE4.includes('data-wap-escuro'), 'o tema escuro é daqui');
  assert.ok(!/body\.dark/.test(CSS_LOTE4), 'o escuro daqui mora no <html> (data-wap-escuro), nunca depende do body');
});

test('LOTE 4 JS gerado: entra no modo, só roda com html[data-dd-wap], e não usa o que o modo proíbe (observador, timer, innerHTML, ouvinte novo no documento, escrita no Chatwoot)', () => {
  const js = modoWhatsappJs({ CHATWOOT_MODO_WHATSAPP_CONTAS: '1' } as NodeJS.ProcessEnv);
  assert.ok(!js.includes('__LOTE4__'), 'o marcador foi substituído');
  assert.ok(js.includes('function atualizarLote4()') && js.includes('function l4Limpa()'));
  assert.ok(GLUE_LOTE4_JS.includes('if (!visualWap()) { if (l4Ativo) { l4Ativo = false; l4Limpa(); } return; }'), 'sem a escolha «WhatsApp Web» desfaz e sai');
  const bloco = js.slice(js.indexOf('var L4 = (function(){'), js.indexOf('function passar(){'));
  assert.ok(bloco.length > 20000, 'o bloco inteiro foi achado');
  for (const proibido of ['MutationObserver', 'setTimeout', 'setInterval', 'innerHTML', 'insertAdjacentHTML', 'outerHTML', 'eval(', 'document.addEventListener', 'new Function', '`', '${', '.dispatch(', 'XMLHttpRequest', 'sendBeacon']) assert.ok(!bloco.includes(proibido), `proibido: ${proibido}`);
  assert.ok(!/\bfetch\(/.test(bloco), 'nada de fetch: a única leitura de rede é o GET de anexos pelo axios do próprio Chatwoot');
  const redes = [...bloco.matchAll(/\bax\.(\w+)\(/g)].map((m) => m[1]);
  assert.deepEqual(redes, ['get'], 'só leitura (GET /conversations/<id>/attachments)');
  assert.ok(!/\b(ax|axios|api)\.(post|put|patch|delete)\(/.test(bloco) && !/cwApi\('(POST|PUT|PATCH|DELETE)'/.test(bloco), 'nenhuma escrita no Chatwoot');
  assert.deepEqual([...bloco.matchAll(/(\w+(?:\.\w+)*)\.(?:post|put|patch|delete)\(/g)].map((m) => m[1]), ['window.CSS.highlights', 'window.CSS.highlights'], 'os únicos «delete» são do destaque da pesquisa (CSS.highlights), nunca de rede');
  assert.ok(!/localStorage\.(setItem|removeItem)\([^)]*(draft|messageReply)/.test(bloco), 'não mexe nos rascunhos nem na resposta do Chatwoot');
  assert.deepEqual([...bloco.matchAll(/localStorage\.(\w+)\('([^']+)'/g)].map((m) => `${m[1]} ${m[2]}`), ['getItem dd-wap-tema', 'setItem dd-wap-tema'], 'o único dado guardado é o tema');
  assert.deepEqual([...bloco.matchAll(/\b(\w+)\.dispatchEvent\(new (\w+)\('(\w+)'/g)].map((m) => `${m[1]} ${m[2]} ${m[3]}`), ['el MouseEvent contextmenu', 'document KeyboardEvent keydown'], 'os únicos eventos sintéticos do lote: abrir o menu de clique direito do próprio Chatwoot (el) e fechá-lo com Esc (document)');
  assert.deepEqual([...bloco.matchAll(/document\.dispatchEvent\(new (\w+)\('(\w+)', \{ key: '(\w+)'/g)].map((m) => `${m[1]} ${m[2]} ${m[3]}`), ['KeyboardEvent keydown Escape'], 'e o Esc que o fecha quando o item «Responder» não aparece; nunca Enter, nunca envio');
  assert.deepEqual([...bloco.matchAll(/(\w+)\.click\(\)/g)].map((m) => m[1]), ['e', 'todos', 'b', 'f', 'alvo'], 'cliques que um humano faria: Enter/Espaço nos nossos botões (e), a aba «Todos» (chip Tudo), a seta do visor, «Fechar» da tela do contato e «Responder» do menu; nunca «Enviar»');
  assert.ok(!/\.pushState|\.replaceState|location\.(assign|replace|href\s*=)/.test(bloco), 'não navega');
  // os de toque ficam no painel da conversa (nunca no document); rAF só na forma já usada
  assert.ok(/pn\.addEventListener\('touchstart'/.test(bloco) && !/document\.addEventListener\('touch/.test(bloco));
  for (const m of bloco.matchAll(/requestAnimationFrame\(/g)) assert.ok(bloco.slice(Math.max(0, m.index! - 70), m.index!).includes("typeof requestAnimationFrame === 'function'") || bloco.slice(m.index! - 30, m.index!).includes('requestAnimationFrame'), 'rAF só com a guarda typeof');
  assert.doesNotThrow(() => new Function(js.replace(/^\s*<script[^>]*>|<\/script>\s*$/g, '')), 'sintaxe do JS gerado');
  // o doc de «Atual»: nada entra no CSS sem o escopo (o <style> único do modo carrega o CSS do lote 4)
  assert.ok(js.includes('data-wap-chips'));
});

test('LOTE 4 limpeza: voltar a «Atual» tira o que foi criado (chips, cartão, lupa, tema), restaura o texto trocado e o título, e some com as marcas', () => {
  class El {
    attrs = new Map<string, string>(); filhos: El[] = []; parentNode: El | null = null; style: Record<string, string> = {}; className = ''; private _t = ''; type = '';
    constructor(public tag = 'div') {}
    get textContent(): string { return this.filhos.length ? this.filhos.map((f) => f.textContent).join('') : this._t; } set textContent(v: string) { this._t = v; }
    get classList() { const self = this; return { contains: (c: string) => self.className.split(/\s+/).includes(c), add: (c: string) => { self.className = (self.className + ' ' + c).trim(); }, remove: (c: string) => { self.className = self.className.split(/\s+/).filter((x) => x && x !== c).join(' '); } }; }
    setAttribute(k: string, v: string) { this.attrs.set(k, String(v)); } getAttribute(k: string) { return this.attrs.get(k) ?? null; } hasAttribute(k: string) { return this.attrs.has(k); } removeAttribute(k: string) { this.attrs.delete(k); }
    appendChild(e: El) { this.filhos.push(e); e.parentNode = this; return e; } removeChild(e: El) { this.filhos.splice(this.filhos.indexOf(e), 1); e.parentNode = null; return e; }
    desc(): El[] { return this.filhos.flatMap((f) => [f, ...f.desc()]); }
    casa(sel: string): boolean { const m = /^\[([\w-]+)(?:=([\w-]+))?\]$/.exec(sel); if (!m) return false; const v = this.attrs.get(m[1]!); return v !== undefined && (m[2] === undefined || v === m[2]); }
    querySelectorAll(sel: string): El[] { const alts = sel.split(',').map((x) => x.trim()); return this.desc().filter((e) => alts.some((a) => e.casa(a))); }
    querySelector(sel: string): El | null { return this.querySelectorAll(sel)[0] ?? null; }
  }
  const html = new El('html'), body = new El('body'); html.appendChild(body);
  const marca = (tag: string, a: string, v = '') => { const e = new El(tag); e.setAttribute(a, v); body.appendChild(e); return e; };
  const chips = marca('div', 'data-wap-chips'), cartao = marca('div', 'data-wap-midia'), lupa = marca('button', 'data-wap-lupa'), tema = marca('div', 'data-wap-tema'), nl = marca('div', 'data-wap-naolidas');
  const orig = marca('span', 'data-wap-orig', 'Resolvidas'); orig.textContent = 'Arquivadas';
  const linha = marca('div', 'data-wap-nl'); linha.setAttribute('data-wap-esp', ''); linha.setAttribute('data-wap-oculto', '');
  const visor = marca('div', 'data-wap-visor'), galeria = marca('div', 'data-wap-galeria'), pesq = marca('div', 'data-wap-pesq');
  html.setAttribute('data-wap-f', 'nl'); html.setAttribute('data-wap-escuro', ''); html.className = 'dark';
  const doc = { documentElement: html, body, title: '(3) Conversas', querySelectorAll: (s: string) => html.querySelectorAll(s), querySelector: (s: string) => html.querySelector(s), createElement: (t: string) => new El(t) };
  const ctx: Record<string, unknown> = { document: doc, window: { CSS: { highlights: new Map() }, axios: undefined }, location: { pathname: '/app/accounts/1/conversations/5' }, localStorage: { getItem: () => null, setItem() {} }, LIGADO: true, Date, String, Number, Object, Array, Math, RegExp };
  vm.createContext(ctx);
  vm.runInContext(`function visualWap(){ return LIGADO; } function desktop(){ return true; } function loja(){ return null; }
    var L4 = (function(){${LOGICA_LOTE4_JS}})();${GLUE_LOTE4_JS}`, ctx);
  vm.runInContext('l4Ativo = true; l4.tituloMexido = true; l4.escuroPorNos = true;', ctx);
  ctx.LIGADO = false; vm.runInContext('atualizarLote4()', ctx);
  for (const e of [chips, cartao, lupa, tema, nl, visor, galeria, pesq]) assert.equal(e.parentNode, null, `removido: ${[...e.attrs.keys()][0]}`);
  assert.equal(orig.textContent, 'Resolvidas'); assert.equal(orig.hasAttribute('data-wap-orig'), false);
  assert.deepEqual(['data-wap-nl', 'data-wap-esp', 'data-wap-oculto'].map((a) => linha.hasAttribute(a)), [false, false, false]);
  assert.equal(html.hasAttribute('data-wap-f'), false); assert.equal(html.hasAttribute('data-wap-escuro'), false);
  assert.equal(html.className.includes('dark'), false, 'o dark que o tema pôs sai');
  assert.equal(doc.title, 'Conversas', 'o contador do título sai');
});
