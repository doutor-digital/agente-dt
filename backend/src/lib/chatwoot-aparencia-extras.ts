/**
 * Aparência «WhatsApp Web» — EXTRAS (aprovados pelo João em 11/12/2026: extras.js, todos ligados; sem painel de ligar e desligar). A prévia ao passar o mouse NÃO está aqui: é a «Só a última» do módulo da prévia.
 *
 *  1. INICIAIS COLORIDAS no lugar do boneco cinza (lista e cabeçalho): a cor sai do nome, entre 8 pares de fundo e letra.
 *  2. ESQUELETO enquanto a tela carrega: blocos animados na lista vazia carregando e nas mensagens quando se troca de conversa (some em até 2,5 s ou assim que as mensagens chegam).
 *  3. JANELA DE 24 H, só no WhatsApp oficial: um selinho em cima da caixa de resposta («Janela aberta · fecha em 5 h», âmbar com menos de 4 h, vermelho «Janela fechada · só modelo aprovado»).
 *  4. TRILHA DA ETAPA: 5 tracinhos de 3 px EMBAIXO do botão «Etapa» (largura do botão menos 20 px); clicar abre o menu «Etapa». Perdido, Frio e Resgate apagam os tracinhos. Só com o botão «Etapa» à vista.
 *  5. ATALHOS: ↑ ↓ trocam de conversa, «/» abre a busca, «?» mostra a ajuda e Ctrl+K abre o menu rápido de ações (digitar filtra). Nada vale com a pessoa digitando, com menu ou janela aberta.
 *
 * Só LÊ a tela e a loja (não grava nada; o «Desfazer» da etapa é a barra de 8 s do modo, uma só). Tudo único: o que a reaplicação deixar para trás é removido. Texto de dado só por `textContent`.
 * Cuidados: CSS escopado em `html[data-dd-wap][data-dd-wa]`, sem barra invertida, imagens só `data:`; `prefers-reduced-motion` respeitado.
 */
import { ROTULO_DA_ETAPA, rotuloDaEtapa } from './chatwoot-etapas-molde.js';

const J = (v: unknown): string => JSON.stringify(v);
const P = 'html[data-dd-wap][data-dd-wa]';
const svg = (corpo: string, cor: string, larg = 2) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='${cor}' stroke-width='${larg}' stroke-linecap='round' stroke-linejoin='round'>${corpo}</svg>`)}")`;
const RELOGIO = '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>';
const BUSCA = '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>';
const CORES: Array<[string, string]> = [['#d9f2e6', '#0f7b55'], ['#e1edff', '#1d5fbf'], ['#fde6df', '#b4432a'], ['#efe6ff', '#6d3fc0'], ['#fff1d1', '#8a5a00'], ['#dcf3f6', '#0e7480'], ['#fde4ef', '#b0306f'], ['#e9edf1', '#4a5a66']];
const AV = `${P} #app :is(.conversations-list,[data-wap-cab]) [class*="group/avatar"][data-dd-ini]`;

export const CSS_EXTRAS = `
@keyframes ddExBrilho{to{background-position:-150% 0}}
@keyframes ddExFundo{from{opacity:0}}
@keyframes ddExCaixa{from{opacity:0;transform:translateY(-6px) scale(.98)}}
@keyframes ddExSobe{from{opacity:0;transform:translateY(6px)}}
${CORES.map((c, i) => `${P} [data-dd-ini="${i}"]{--dd-ini-f:${c[0]};--dd-ini-t:${c[1]}}`).join('\n')}
${AV} > span:has(> span.select-none){background:var(--dd-ini-f)!important}
${AV} span.select-none{visibility:visible!important;color:var(--dd-ini-t)!important;font-weight:600!important;letter-spacing:.02em!important}
${P} .dd-ex-brilho{background:linear-gradient(90deg,#eef1f3 0%,#f7f8f9 40%,#eef1f3 80%) 0 0/300% 100%;animation:ddExBrilho 1.2s linear infinite}
${P} #dd-ex-esq-lista{position:absolute;left:0;right:0;bottom:0;z-index:5;padding:6px 12px;background:#fff}
${P} #dd-ex-esq-lista .l{display:flex;align-items:center;gap:12px;height:76px;border-bottom:1px solid #f0f2f5}
${P} #dd-ex-esq-lista .a{flex:0 0 48px;height:48px;border-radius:50%}
${P} #dd-ex-esq-lista .x{flex:1}
${P} #dd-ex-esq-lista .x i{display:block;height:11px;margin:7px 0;border-radius:6px}
${P} #dd-ex-esq-msgs{position:absolute;inset:0;z-index:5;display:flex;flex-direction:column;justify-content:flex-end;gap:10px;padding:24px 8%;pointer-events:none}
${P} #dd-ex-esq-msgs i{display:block;width:42%;height:38px;border-radius:10px}
${P} #dd-ex-esq-msgs i.s{align-self:flex-end;width:34%}
${P} .dd-ex-janela{position:absolute;top:-30px;right:16px;z-index:3;display:inline-flex;align-items:center;gap:5px;height:22px;padding:0 9px 0 7px;border-radius:999px;background:rgba(255,255,255,.92);box-shadow:0 1px 2px rgba(11,20,26,.12);font:500 11.5px/1 var(--dd-wa-fonte);color:#54656f;pointer-events:none;backdrop-filter:blur(4px)}
${P} .dd-ex-janela::before{content:"";width:12px;height:12px;background:var(--dd-ex-ic) center/12px no-repeat}
${P} .dd-ex-janela[data-e="ok"]{--dd-ex-ic:${svg(RELOGIO, '#54656f')}}
${P} .dd-ex-janela[data-e="pouco"]{--dd-ex-ic:${svg(RELOGIO, '#7a5600')};background:#fff4cc;color:#7a5600;font-weight:600}
${P} .dd-ex-janela[data-e="fechada"]{--dd-ex-ic:${svg(RELOGIO, '#b42318')};background:#fde8e6;color:#b42318;font-weight:600}
${P} .dd-ex-trilha{position:fixed;display:block;box-sizing:border-box;height:7px;padding:2px 0;border:0;border-radius:4px;background:transparent;cursor:pointer}
${P} .dd-ex-trilha:hover .p i:not(.f):not(.a){background:#cfd6da}
${P} .dd-ex-trilha:focus-visible{outline:2px solid #00a884;outline-offset:2px}
${P} .dd-ex-trilha .p{display:flex;gap:3px;width:100%}
${P} .dd-ex-trilha .p i{display:block;flex:1 1 0;height:3px;border-radius:2px;background:#e2e7ea;transition:background-color .25s}
${P} .dd-ex-trilha .p i.f,${P} .dd-ex-trilha .p i.a{background:#00a884}
${P} .dd-ex-trilha[data-fora] .p i{background:#e2e7ea}
${P} #dd-ex-menu{position:fixed;inset:0;z-index:2147483200;display:flex;justify-content:center;align-items:flex-start;padding-top:14vh;background:rgba(11,20,26,.28);font-family:var(--dd-wa-fonte);animation:ddExFundo .14s both}
${P} #dd-ex-menu .c{width:min(520px,92vw);overflow:hidden;border-radius:14px;background:#fff;box-shadow:0 24px 60px rgba(11,20,26,.3);animation:ddExCaixa .18s cubic-bezier(.2,.9,.25,1) both}
${P} #dd-ex-menu input{width:100%;height:52px;box-sizing:border-box;padding:0 16px 0 44px;border:0;border-bottom:1px solid #f0f2f5;outline:0;background:${svg(BUSCA, '#8696a0')} 16px center/18px no-repeat;font:16px var(--dd-wa-fonte);color:#111b21}
${P} #dd-ex-menu input:focus-visible{box-shadow:inset 0 -2px 0 #00a884}
${P} #dd-ex-menu ul{max-height:50vh;margin:0;padding:6px;overflow:auto;list-style:none}
${P} #dd-ex-menu li{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:40px;padding:0 12px;border-radius:9px;font-size:14px;color:#111b21;cursor:pointer}
${P} #dd-ex-menu li[aria-selected="true"]{background:#f0faf7;color:#00664f}
${P} #dd-ex-menu kbd,${P} #dd-ex-ajuda kbd{display:inline-flex;align-items:center;justify-content:center;min-width:22px;height:22px;padding:0 6px;border-radius:6px;background:#f0f2f5;color:#54656f;font:600 11.5px/1 var(--dd-wa-fonte)}
${P} #dd-ex-menu .vazio{padding:16px;font-size:13.5px;color:#667781}
${P} #dd-ex-ajuda{position:fixed;right:20px;bottom:20px;z-index:2147483200;box-sizing:border-box;width:300px;max-width:calc(100vw - 24px);padding:14px 16px;border-radius:14px;background:#fff;box-shadow:0 16px 40px rgba(11,20,26,.22);font:13.5px/1.4 var(--dd-wa-fonte);color:#111b21;animation:ddExSobe .18s both}
${P} #dd-ex-ajuda h4{margin:0 0 8px;font-size:13px;font-weight:700;color:#54656f}
${P} #dd-ex-ajuda div{display:flex;align-items:center;justify-content:space-between;padding:5px 0}
@media (prefers-reduced-motion: reduce){
${P} .dd-ex-brilho,${P} #dd-ex-menu,${P} #dd-ex-menu .c,${P} #dd-ex-ajuda{animation:none!important}
${P} .dd-ex-trilha .p i{transition:none}
}
`.trim();

/**
 * Funções puras dos extras (testadas com `new Function`; no navegador entram no MESMO bloco do modo, como `LEX`). Nada aqui toca o DOM.
 *  - CORES: número de pares de cor; hash(texto): inteiro estável; corDe(nome): índice da cor;
 *  - janelaDe(chat, agora): { estado: 'ok'|'pouco'|'fechada', texto } contando pela última mensagem do PACIENTE; null sem conversa, ou sem mensagem do paciente carregada
 *    quando o Chatwoot não diz que a janela fechou (can_reply === false);
 *  - passoDaEtapa(etapa): { idx, fora, rot }: qual dos 5 tracinhos acende (idx -1 e `fora` em Perdido/Frio/Resgate);
 *  - semAcento(t), filtrarAcoes(nomes, q): índices das ações cujo nome contém a busca (sem acento, sem caixa).
 */
export const LOGICA_EXTRAS_JS = String.raw`
  var NCORES = 8;
  // o nome que a pessoa lê por etapa (fonte única: chatwoot-etapas-molde.ts); o valor guardado no cartão não muda
  var ROT_ETAPA = ${J(ROTULO_DA_ETAPA)};
  var PASSOS = [['Novo', ['', 'Novo lead']], ['Qualifica', ['Sofia qualifica', 'Esperando humano']], ['Agendou', ['Agendado', 'Confirmado']], ['Veio', ['Compareceu', 'Pós-consulta']], ['Fechou', ['Fechou']]];
  var FORA = { Perdido: 1, Frio: 1, Resgate: 1 };
  function hash(s){ var h = 0, t = String(s); for (var i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) >>> 0; return h; }
  function corDe(nome){ return hash(String(nome || '').trim().toLowerCase()) % NCORES; }
  function janelaDe(ch, agora){
    if (!ch) return null;
    var ult = 0, ms = ch.messages || [], i;
    for (i = 0; i < ms.length; i++) if (ms[i].message_type === 0 && ms[i].created_at > ult) ult = ms[i].created_at;
    var lnam = ch.last_non_activity_message; if (lnam && lnam.message_type === 0 && lnam.created_at > ult) ult = lnam.created_at;
    // sem mensagem do paciente entre as carregadas, quem sabe é o Chatwoot: só «fechada» se ele disser que não dá para responder; senão, sem selo
    if (!ult) return ch.can_reply === false ? { estado: 'fechada', texto: 'Janela fechada · só modelo aprovado' } : null;
    var resta = ult + 86400 - agora / 1000;
    if (ch.can_reply === false || resta <= 0) return { estado: 'fechada', texto: 'Janela fechada · só modelo aprovado' };
    var h = Math.floor(resta / 3600), mi = Math.floor((resta % 3600) / 60), q = h >= 1 ? h + ' h' + (h < 4 && mi ? ' ' + mi + ' min' : '') : mi + ' min', estado = resta < 4 * 3600 ? 'pouco' : 'ok';
    return { estado: estado, texto: (estado === 'ok' ? 'Janela aberta · fecha em ' : 'Janela fecha em ') + q };
  }
  // trat = a conversa é do funil Tratamento: quem chegou lá já fechou, então os 5 tracinhos acendem inteiros e o rótulo diz a etapa do tratamento («Em tratamento»); cancelado fica fora, como Perdido
  function passoDaEtapa(e, trat){
    e = String(e || '').trim();
    if (trat) return e === 'Tratamento cancelado' ? { idx: -1, fora: e, rot: e } : { idx: PASSOS.length - 1, fora: '', rot: e || 'Entrada' };
    if (FORA[e]) return { idx: -1, fora: e, rot: e };
    var idx = -1; for (var i = 0; i < PASSOS.length; i++) if (PASSOS[i][1].indexOf(e) >= 0) idx = i;
    if (idx < 0) idx = 0;
    return { idx: idx, fora: '', rot: e === 'Pós-consulta' ? e : (Object.prototype.hasOwnProperty.call(ROT_ETAPA, e) ? ROT_ETAPA[e] : PASSOS[idx][0]) };
  }
  function semAcento(t){ return String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
  function filtrarAcoes(nomes, q){ var b = semAcento(String(q || '').trim()), r = []; for (var i = 0; i < nomes.length; i++) if (semAcento(nomes[i]).indexOf(b) >= 0) r.push(i); return r; }
  return { NCORES: NCORES, PASSOS: PASSOS, hash: hash, corDe: corDe, janelaDe: janelaDe, passoDaEtapa: passoDaEtapa, semAcento: semAcento, filtrarAcoes: filtrarAcoes };
`;

/**
 * A cola com o DOM. Entra no MESMO bloco do modo, por isso usa `loja()`, `conversa()`, `etapaAtual()`, `nomeDaEtapa()` e `etapaAberta()`.
 */
export const GLUE_EXTRAS_JS = String.raw`
  var exOuvindo = false, exMenu = null, exAjuda = null, exMsgsT = 0, exRotaFim = null, exRotaTentou = false;
  function exNo(tag, cls, txt){ var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function exTira(e){ if (e && e.parentNode) e.parentNode.removeChild(e); }
  function exTiraTodos(sel){ var l = document.querySelectorAll(sel); for (var i = 0; i < l.length; i++) exTira(l[i]); }
  function exDigitando(t){ return !!(t && t.closest && t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], .ProseMirror')); }
  // setas, «/» e «?» só com o foco no corpo da página, na lista ou nas mensagens: com o foco num controle (o «Editar contato» do Chatwoot é um div.fixed SEM role,
  // a janela «Mesclar» nasce no painel do contato, que o algoAberto pula de propósito) a tecla fica com ele
  function exFocoLivre(){ var f = document.activeElement; return !f || f === document.body || f === document.documentElement || !!(f.closest && f.closest('.conversations-list, ul.conversation-panel')); }
  // 1) iniciais coloridas: só um atributo com o índice da cor, escrito quando muda
  function exMarcarIniciais(){
    var linhas = document.querySelectorAll('.conversations-list .conversation'), i, av, h, v;
    for (i = 0; i < linhas.length; i++) {
      av = linhas[i].querySelector('[class*="group/avatar"]'); h = linhas[i].querySelector('h4'); if (!av || !h) continue;
      v = String(LEX.corDe(h.textContent)); if (av.getAttribute('data-dd-ini') !== v) av.setAttribute('data-dd-ini', v);
    }
    var cab = document.querySelector('[data-wap-cab] [class*="group/avatar"]'), ch = conversa();
    if (cab && ch && ch.id) { v = String(LEX.corDe(ch.meta && ch.meta.sender && ch.meta.sender.name)); if (cab.getAttribute('data-dd-ini') !== v) cab.setAttribute('data-dd-ini', v); }
  }
  // 2) esqueleto: lista vazia carregando e conversa trocando
  function exEsqLista(){
    var w = document.querySelector('.conversations-list-wrap'), s = loja(), g = s && s.getters;
    var quer = !!(w && g && g.getChatListLoadingStatus && !document.querySelector('.conversations-list .conversation')), velhos = document.querySelectorAll('#dd-ex-esq-lista'), i;
    if (!quer) { for (i = 0; i < velhos.length; i++) exTira(velhos[i]); return; }
    for (i = 1; i < velhos.length; i++) exTira(velhos[i]);
    if (velhos.length) return;
    var lista = document.querySelector('.conversations-list'), topo = lista ? lista.getBoundingClientRect().top - w.getBoundingClientRect().top : 120;
    var e = exNo('div'); e.id = 'dd-ex-esq-lista'; e.style.top = Math.max(0, topo) + 'px';
    for (i = 0; i < 7; i++) {
      var l = exNo('div', 'l'), x = exNo('div', 'x'), a = exNo('i', 'dd-ex-brilho'), b = exNo('i', 'dd-ex-brilho');
      a.style.width = (40 + (i * 13) % 35) + '%'; b.style.width = (60 + (i * 7) % 30) + '%';
      x.appendChild(a); x.appendChild(b); l.appendChild(exNo('div', 'a dd-ex-brilho')); l.appendChild(x); e.appendChild(l);
    }
    w.appendChild(e);
  }
  function exEsqMsgs(mostrar){
    if (exMsgsT) clearTimeout(exMsgsT); exMsgsT = 0;
    var velhos = document.querySelectorAll('#dd-ex-esq-msgs'), i;
    if (!mostrar) { for (i = 0; i < velhos.length; i++) exTira(velhos[i]); return; }
    var ul = document.querySelector('ul.conversation-panel'), pai = ul && ul.parentNode; if (!pai || velhos.length) return;
    var e = exNo('div'); e.id = 'dd-ex-esq-msgs';
    ['', 's', '', 's', ''].forEach(function(k){ e.appendChild(exNo('i', (k + ' dd-ex-brilho').trim())); });
    pai.appendChild(e); exMsgsT = setTimeout(function(){ exEsqMsgs(false); }, 2500);
  }
  function exRota(para, de){
    if (!para || !de || para.path === de.path || !/\/conversations\/\d+/.test(String(para.path))) return;
    if (document.querySelectorAll('ul.conversation-panel > .message-bubble-container').length < 2) exEsqMsgs(true);
  }
  function exLigarRota(){
    if (exRotaTentou) return;
    try {
      var app = document.getElementById('app'), vue = app && app.__vue_app__, rt = vue && vue.config && vue.config.globalProperties && vue.config.globalProperties.$router;
      if (rt && rt.afterEach) { exRotaFim = rt.afterEach(function(para, de){ try { exRota(para, de); } catch (e) {} }); exRotaTentou = true; }
    } catch (e) {}
  }
  // 3) janela de 24 h
  function exJanela(){
    var rb = document.querySelector('.reply-box'), ch = conversa(), s = loja(), ib = null;
    try { ib = ch && ch.inbox_id && s && s.getters && s.getters['inboxes/getInbox'] ? s.getters['inboxes/getInbox'](ch.inbox_id) : null; } catch (e) { ib = null; }
    var velhos = document.querySelectorAll('.dd-ex-janela'), i, b = null;
    if (!rb || !ch || !ch.id || !ib || ib.channel_type !== 'Channel::Whatsapp') { for (i = 0; i < velhos.length; i++) exTira(velhos[i]); return; }
    for (i = 0; i < velhos.length; i++) { if (!b && velhos[i].parentNode === rb) b = velhos[i]; else exTira(velhos[i]); }
    var j = LEX.janelaDe(ch, Date.now()); if (!j) { if (b) exTira(b); return; }
    if (!b) { b = exNo('div', 'dd-ex-janela'); b.setAttribute('role', 'status'); rb.appendChild(b); }
    if (b.getAttribute('data-e') !== j.estado) b.setAttribute('data-e', j.estado);
    if (b.textContent !== j.texto) b.textContent = j.texto;
  }
  // 4) trilha da etapa: 5 tracinhos embaixo do botão «Etapa»
  function exTrilha(){
    var ets = document.querySelectorAll('[data-dd-wa-etapa]'), et = null, i;
    for (i = 0; i < ets.length; i++) if (ets[i].getClientRects && ets[i].getClientRects().length) { et = ets[i]; break; }
    var ch = conversa(), velhas = document.querySelectorAll('.dd-ex-trilha'), t = velhas[0] || null;
    for (i = 1; i < velhas.length; i++) exTira(velhas[i]);
    if (!et || !ch || !ch.id) { exTira(t); return; }
    if (!t) {
      t = exNo('button', 'dd-ex-trilha'); t.type = 'button';
      var p = exNo('span', 'p'); for (i = 0; i < LEX.PASSOS.length; i++) p.appendChild(exNo('i')); t.appendChild(p);
      t.addEventListener('click', function(ev){ ev.preventDefault(); ev.stopPropagation(); var ab = document.querySelector('[data-dd-wa-etapa] > button.abre'); if (ab) ab.click(); });
      document.body.appendChild(t);
    }
    var re = et.getBoundingClientRect(), zi = window.getComputedStyle ? getComputedStyle(et).zIndex : 'auto';
    var pos = { left: Math.round(re.left + 10) + 'px', top: Math.round(re.bottom - 3) + 'px', width: Math.max(40, Math.round(re.width - 20)) + 'px', zIndex: !zi || zi === 'auto' ? '30' : zi };
    for (var k in pos) if (Object.prototype.hasOwnProperty.call(pos, k) && t.style[k] !== pos[k]) t.style[k] = pos[k];
    var tr = emTratamento(ch), e = tr ? etapaDoTrat(ch) : etapaAtual(ch), st = LEX.passoDaEtapa(e, tr), chave = st.idx + '|' + st.fora + '|' + st.rot;
    if (t.getAttribute('data-k') === chave) return; t.setAttribute('data-k', chave);
    if (st.fora) t.setAttribute('data-fora', st.fora); else t.removeAttribute('data-fora');
    var is = t.querySelectorAll('.p i'); for (i = 0; i < is.length; i++) is[i].className = st.fora ? '' : i < st.idx ? 'f' : i === st.idx ? 'a' : '';
    t.title = 'Etapa: ' + (e ? (tr ? nomeDoTrat(e) : nomeDaEtapa(e)) : 'Novo lead') + ' · clique para mudar'; t.setAttribute('aria-label', t.title);
  }
  // 5) atalhos de teclado e menu rápido (Ctrl+K)
  function exLinhas(){ var l = document.querySelectorAll('.conversations-list .conversation'), r = [], i; for (i = 0; i < l.length; i++) r.push(l[i]); return r.sort(function(a, b){ return a.getBoundingClientRect().top - b.getBoundingClientRect().top; }); }
  function exAndar(d){
    var ls = exLinhas(); if (!ls.length) return;
    var i = -1, k; for (k = 0; k < ls.length; k++) if (ls[k].classList && ls[k].classList.contains('active')) { i = k; break; }
    var alvo = ls[i < 0 ? 0 : Math.max(0, Math.min(ls.length - 1, i + d))]; if (!alvo || alvo === ls[i]) return;
    alvo.click(); if (alvo.scrollIntoView) alvo.scrollIntoView({ block: 'nearest' });
  }
  function exClicarTexto(sel, re){ var l = document.querySelectorAll(sel), i; for (i = 0; i < l.length; i++) if (re.test(String(l[i].innerText || l[i].textContent || '').trim())) { l[i].click(); return true; } return false; }
  function exBuscar(){ var b = document.querySelector('[data-wap-busca]'); if (b && b.click) b.click(); }
  var EX_FILTRO = '[data-fe-barra] button[data-id]';
  // o chip do filtro pelo identificador (data-id), NUNCA pelo texto: o nome do botão muda (ex.: «Esperando você» virou «Esperando atendimento») e o atalho parava de achar
  function exClicarFiltro(id){ var l = document.querySelectorAll(EX_FILTRO), i; for (i = 0; i < l.length; i++) if (l[i].getAttribute('data-id') === id) { l[i].click(); return true; } return false; }
  function exAcoes(){
    return [
      ['Mudar a etapa', function(){ var b = document.querySelector('[data-dd-wa-etapa] > button.abre'); if (b) b.click(); }, ''],
      ['Escrever nota interna', function(){ exClicarTexto('.reply-box button, .reply-box [role=tab]', /Mensagem Privada|Nota privada|Nota interna/i); }, ''],
      ['Respostas prontas', function(){ exClicarTexto('.reply-box button', /^Respostas prontas$/i); }, ''],
      ['Modelos do WhatsApp', function(){ exClicarTexto('.reply-box button', /Modelos do WhatsApp/i); }, ''],
      ['Próxima conversa', function(){ exAndar(1); }, '↓'], ['Conversa anterior', function(){ exAndar(-1); }, '↑'],
      ['Filtro: ' + ${J(rotuloDaEtapa('Esperando humano'))}, function(){ exClicarFiltro('esp'); }, ''],
      ['Filtro: Agendados', function(){ exClicarFiltro('ag'); }, ''],
      ['Filtro: Resgate', function(){ exClicarFiltro('resg'); }, ''],
      ['Filtro: Tudo', function(){ exClicarFiltro('tudo'); }, ''],
      ['Buscar conversa', exBuscar, '/'], ['Ver atalhos', function(){ exAbrirAjuda(true); }, '?']
    ];
  }
  function exFecharMenu(){ exTira(exMenu); exMenu = null; }
  function exAbrirMenu(){
    exFecharMenu(); exTiraTodos('#dd-ex-menu');
    var volta = document.activeElement, acoes = exAcoes(), nomes = acoes.map(function(a){ return a[0]; }), vis = [], sel = 0;
    var m = exNo('div'); m.id = 'dd-ex-menu'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-label', 'Menu rápido');
    var c = exNo('div', 'c'), inp = exNo('input'), ul = exNo('ul'); inp.placeholder = 'O que você quer fazer?'; inp.setAttribute('aria-label', 'Buscar ação'); ul.setAttribute('role', 'listbox');
    c.appendChild(inp); c.appendChild(ul); m.appendChild(c);
    function pintar(){
      while (ul.firstChild) ul.removeChild(ul.firstChild);
      vis = LEX.filtrarAcoes(nomes, inp.value); if (sel >= vis.length) sel = Math.max(0, vis.length - 1);
      if (!vis.length) { ul.appendChild(exNo('div', 'vazio', 'Nada com esse nome')); return; }
      vis.forEach(function(ix, i){
        var a = acoes[ix], li = exNo('li'); li.setAttribute('role', 'option'); li.setAttribute('aria-selected', i === sel ? 'true' : 'false'); li.appendChild(exNo('span', '', a[0]));
        if (a[2]) li.appendChild(exNo('kbd', '', a[2]));
        li.addEventListener('mousemove', function(){ if (sel !== i) { sel = i; pintar(); } }); li.addEventListener('click', function(){ rodar(i); });
        ul.appendChild(li);
      });
    }
    function rodar(i){ var a = acoes[vis[i]]; exFecharMenu(); if (volta && volta.focus) volta.focus(); if (a) setTimeout(a[1], 30); }
    inp.addEventListener('input', function(){ sel = 0; pintar(); });
    inp.addEventListener('keydown', function(e){
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(vis.length - 1, sel + 1); pintar(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); pintar(); }
      else if (e.key === 'Enter') { e.preventDefault(); rodar(sel); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); exFecharMenu(); if (volta && volta.focus) volta.focus(); }
    });
    m.addEventListener('mousedown', function(e){ if (e.target === m) exFecharMenu(); });
    document.body.appendChild(m); exMenu = m; pintar(); inp.focus();
  }
  function exAbrirAjuda(abrir){
    exTiraTodos('#dd-ex-ajuda'); exAjuda = null;
    if (!abrir) return;
    // role=region (e não dialog): a ajuda não é janela que segura as teclas; ela lista justamente as setas e o «/», e o algoAberto contaria um dialog
    var a = exNo('div'); a.id = 'dd-ex-ajuda'; a.setAttribute('role', 'region'); a.setAttribute('aria-label', 'Atalhos');
    a.appendChild(exNo('h4', '', 'Atalhos do teclado'));
    [['Próxima / anterior conversa', '↓ ↑'], ['Buscar conversa', '/'], ['Menu rápido', 'Ctrl K'], ['Mostrar esta ajuda', '?'], ['Fechar', 'Esc']].forEach(function(p){ var d = exNo('div'); d.appendChild(exNo('span', '', p[0])); d.appendChild(exNo('kbd', '', p[1])); a.appendChild(d); });
    document.body.appendChild(a); exAjuda = a;
  }
  function exTecla(e){
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); e.stopPropagation(); if (exMenu) exFecharMenu(); else exAbrirMenu(); return; }
    if (e.key === 'Escape' && exAjuda) { exAbrirAjuda(false); return; }
    if (exMenu || e.ctrlKey || e.metaKey || e.altKey || exDigitando(e.target)) return;
    // com a ajuda aberta, o «?» a fecha
    if (e.key === '?' && exAjuda) { e.preventDefault(); exAbrirAjuda(false); return; }
    if (!exFocoLivre()) return;
    // janela, menu ou balão aberto (do Chatwoot, como .modal-mask, ou nosso): as teclas são dele, nada de trocar de conversa
    if (etapaAberta() || algoAberto() || document.querySelector('#dd-anc-modal, #dd-ln-pop, [data-fe-menu]')) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); exAndar(e.key === 'ArrowDown' ? 1 : -1); }
    else if (e.key === '/') { e.preventDefault(); exBuscar(); }
    else if (e.key === '?') { e.preventDefault(); exAbrirAjuda(!exAjuda); }
  }
  function exAtualizar(){
    if (!exOuvindo) { exOuvindo = true; document.addEventListener('keydown', exTecla, true); }
    exLigarRota();
    try { exMarcarIniciais(); } catch (e) {}
    try { exEsqLista(); } catch (e) {}
    try { exJanela(); } catch (e) {}
    try { exTrilha(); } catch (e) {}
    if (document.querySelector('#dd-ex-esq-msgs') && document.querySelectorAll('ul.conversation-panel > .message-bubble-container').length >= 2) exEsqMsgs(false);
  }
  function exLimpar(){
    if (exOuvindo) document.removeEventListener('keydown', exTecla, true);
    exOuvindo = false; exFecharMenu(); exAbrirAjuda(false); exEsqMsgs(false);
    if (exRotaFim) { try { exRotaFim(); } catch (e) {} exRotaFim = null; } exRotaTentou = false;
    exTiraTodos('#dd-ex-esq-lista, .dd-ex-janela, .dd-ex-trilha');
    var l = document.querySelectorAll('[data-dd-ini]'); for (var i = 0; i < l.length; i++) l[i].removeAttribute('data-dd-ini');
  }
`;

/** O que entra no `menu.js` no lugar de `__PACOTE2__`: as funções puras (`LEX`) e a cola com o DOM. */
export const logicaExtrasJs = () => `var LEX = (function(){${LOGICA_EXTRAS_JS}})();${GLUE_EXTRAS_JS}`;
