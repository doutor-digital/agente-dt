/**
 * Aparência «WhatsApp Web» — PESQUISA NA CONVERSA (prévia aprovada pelo João em 08/12/2026: previa-lote4.js). Só aparece com a escolha
 * «WhatsApp Web» do menu do perfil; em «Atual» nada muda:
 *  - lupa no cabeçalho da conversa (computador) e botão «Pesquisar» na tela do contato (celular);
 *  - pílula de 48 px com campo, contador «2 de 5», setas e voltar; o achado é destacado pela CSS Custom Highlight API (sem mexer no texto das mensagens);
 *  - a busca ignora acento e caixa («avaliacao» acha «AVALIAÇÃO», texto composto ou decomposto) e nunca dá erro com acento solto.
 *
 * O Esc: fecha a pesquisa só quando o foco está nela. Com o foco em qualquer outro lugar o Esc segue para o Chatwoot (nunca é engolido).
 * Cuidados: CSS sem barra invertida e escopado em `html[data-dd-wap][data-dd-wa]`; nenhuma escrita no Chatwoot (só lê o texto já na tela).
 */
const P = 'html[data-dd-wap][data-dd-wa]';
const F = '"Segoe UI","Helvetica Neue",Helvetica,Arial,sans-serif';
const svg = (d: string, cor = '#54656f', w = 2) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='${cor}' stroke-width='${w}' stroke-linecap='round' stroke-linejoin='round'>${d}</svg>`)}")`;
const VOLTA = (cor: string) => svg("<path d='M19 12H5'/><path d='m12 19-7-7 7-7'/>", cor);
const LUPA = "<circle cx='11' cy='11' r='7'/><path d='m20 20-3.5-3.5'/>";

export const CSS_PESQUISA = `
${P} [data-wap-lupa]{width:40px;height:40px;border:0;border-radius:50%;background:transparent;cursor:pointer;display:grid;place-items:center}
${P} [data-wap-lupa]::before{content:"";width:20px;height:20px;background:#54656f;-webkit-mask:${svg(LUPA, 'black')} center/20px no-repeat;mask:${svg(LUPA, 'black')} center/20px no-repeat}
${P} [data-wap-lupa]:hover{background:rgba(11,20,26,.06)}
@media (max-width:767px){ ${P} [data-wap-lupa]{display:none} }
${P} section > div.max-w-sm.fixed div.w-full:has(> span > button > .i-ph-chat-circle-dots) button[data-wap-bt=pesq]::before{background-image:${svg(LUPA, '#111b21')}!important}
${P} section > div.max-w-sm.fixed div.w-full:has(> span > button > .i-ph-chat-circle-dots) [data-wap-bt=pesq]::after{content:"Pesquisar"}
@media (min-width:768px){ ${P} [data-wap-bt=pesq]{display:none!important} }
${P} [data-wap-pesq]{position:absolute;left:0;right:0;top:0;z-index:57;height:64px;display:flex;align-items:center;padding:0 10px;background:#fff;border-bottom:1px solid #e9edef;box-sizing:border-box}
${P} [data-wap-pesq] .pill{flex:1;min-width:0;height:48px;display:flex;align-items:center;gap:2px;padding:0 6px 0 4px;border-radius:24px;background:#f0f2f5}
${P} [data-wap-pesq] input{flex:1;min-width:0;height:44px!important;border:0!important;outline:0!important;box-shadow:none!important;background:transparent!important;padding:0 6px!important;margin:0!important;font:400 17px ${F}!important;color:#111b21!important;-webkit-appearance:none;appearance:none}
${P} [data-wap-pesq] input::placeholder{color:#667781}
${P} [data-wap-pesq] input::-webkit-search-cancel-button{display:none}
${P} [data-wap-pesq] button{width:40px;height:40px;border:0;border-radius:50%;background:transparent center/22px no-repeat;cursor:pointer;flex:none;padding:0;font-size:0}
${P} [data-wap-pesq] button:active{background-color:rgba(11,20,26,.08)}
${P} [data-wap-pesq] button[data-a=fecha]{background-image:${VOLTA('#3b4a54')}}
${P} [data-wap-pesq] button[data-a=sobe]{background-image:${svg("<path d='m18 15-6-6-6 6'/>", '#54656f')}}
${P} [data-wap-pesq] button[data-a=desce]{background-image:${svg("<path d='m6 9 6 6 6-6'/>", '#54656f')}}
${P} [data-wap-pesq]:not([data-tem]) :is(small,button[data-a=sobe],button[data-a=desce]){display:none!important}
${P} [data-wap-pesq] small{font:400 13px ${F};color:#667781;white-space:nowrap;padding:0 4px}
${P} ::highlight(wap-achou){background-color:#ffe08a;color:#111b21}
${P} ::highlight(wap-atual){background-color:#f5a623;color:#111b21}
`.trim();

/** Funções puras da pesquisa (testadas com `new Function`; no navegador entram no MESMO bloco do modo, como `LP`). Nada aqui toca o DOM. */
export const LOGICA_PESQUISA_JS = String.raw`
  function tira(t){ return String(t == null ? '' : t).replace(/^\s+|\s+$/g, ''); }
  // sem acento e sem caixa: o acento é tirado ANTES de baixar a caixa (assim «İ» vira «i» e o tamanho de cada letra não muda o resultado)
  function semAcento(s){ return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
  // onde a consulta aparece no texto, em índices do texto ORIGINAL ({ ini, fim }): o texto pode vir composto («ç») ou decomposto («c» + acento solto) e o tamanho
  // do texto sem acento não é o do original. Cada caractere do original guarda a sua posição; o acento solto logo depois do último caractere achado entra no trecho.
  function acharTrechos(texto, consulta){
    var q = semAcento(tira(consulta)), out = []; if (!q) return out;
    var t = String(texto == null ? '' : texto), norm = '', mapa = [], i, k;
    for (i = 0; i < t.length; i++) { var n = semAcento(t.charAt(i)); for (k = 0; k < n.length; k++) { norm += n.charAt(k); mapa.push(i); } }
    var p = norm.indexOf(q);
    while (p >= 0) {
      var ini = mapa[p], fim = mapa[p + q.length - 1] + 1;
      while (fim < t.length && /[̀-ͯ]/.test(t.charAt(fim))) fim++;
      out.push({ ini: ini, fim: fim }); p = norm.indexOf(q, p + q.length);
    }
    return out;
  }
  function volta(i, n){ return n > 0 ? ((i % n) + n) % n : -1; }
  function rotuloAchado(i, n, tem){ return n > 0 ? (i + 1) + ' de ' + n : (tem ? 'nada' : ''); }
  return { tira: tira, semAcento: semAcento, acharTrechos: acharTrechos, volta: volta, rotuloAchado: rotuloAchado };
`;

/**
 * A cola com o DOM. Entra no MESMO bloco do modo (`__PESQUISA__`), por isso usa `visualWap()` e `desktop()`. Regras que cumpre (e o teste confere):
 * só roda com html[data-dd-wap]; sem ele desfaz o que criou; nenhuma escrita no Chatwoot, nenhum observador, nenhum timer, nenhum ouvinte novo no documento, nada de innerHTML.
 */
export const GLUE_PESQUISA_JS = String.raw`
  // ── PESQUISA NA CONVERSA da aparência «WhatsApp Web»: lupa, pílula, setas e destaque pela CSS Custom Highlight API ──
  var psAtivo = false, pq = { achados: [], atual: -1, conv: null };
  function psNo(tag, cls, texto){ var e = document.createElement(tag); if (cls) e.className = cls; if (texto != null) e.textContent = texto; return e; }
  function psFlag(e, a, on){ if (e.hasAttribute(a) !== !!on) { if (on) e.setAttribute(a, ''); else e.removeAttribute(a); } }
  function psTira(e){ if (e && e.parentNode) e.parentNode.removeChild(e); }
  function psTodos(sel, f){ var ns = document.querySelectorAll(sel); for (var i = 0; i < ns.length; i++) f(ns[i]); }
  function psConvId(){ var m = String(location.pathname).match(/\/conversations\/(\d+)/); return m ? Number(m[1]) : null; }
  function psLimpaBusca(){ try { window.CSS.highlights.delete('wap-achou'); window.CSS.highlights.delete('wap-atual'); } catch (e) {} pq.achados = []; pq.atual = -1; }
  function psVai(i){
    var bar = document.querySelector('[data-wap-pesq]'), cont = bar && bar.querySelector('small'), inp = bar && bar.querySelector('input'), tem = !!(inp && LP.tira(inp.value));
    if (!pq.achados.length) { if (cont) cont.textContent = LP.rotuloAchado(0, 0, tem); return; }
    pq.atual = LP.volta(i, pq.achados.length);
    try { var h = new Highlight(); h.add(pq.achados[pq.atual]); window.CSS.highlights.set('wap-atual', h); } catch (e) {}
    var el = pq.achados[pq.atual].startContainer.parentElement; if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (cont) cont.textContent = LP.rotuloAchado(pq.atual, pq.achados.length, tem);
  }
  function psBusca(q){
    psLimpaBusca();
    var bar = document.querySelector('[data-wap-pesq]'); if (!bar) return;
    var cont = bar.querySelector('small'), qq = LP.tira(q); psFlag(bar, 'data-tem', !!LP.semAcento(qq));
    if (!LP.semAcento(qq)) { if (cont) cont.textContent = ''; return; }
    var lista = document.querySelectorAll('ul.conversation-panel .prose, ul.conversation-panel [data-wap-tr]');
    for (var i = 0; i < lista.length; i++) {
      var w = document.createTreeWalker(lista[i], NodeFilter.SHOW_TEXT), nd;
      while ((nd = w.nextNode())) {
        var ts = LP.acharTrechos(nd.nodeValue, qq);
        for (var k = 0; k < ts.length; k++) { try { var r = new Range(); r.setStart(nd, ts[k].ini); r.setEnd(nd, ts[k].fim); pq.achados.push(r); } catch (e) {} } // um trecho que não cabe no nó é pulado, nunca derruba a busca
      }
    }
    try { var h = new Highlight(); for (var j = 0; j < pq.achados.length; j++) h.add(pq.achados[j]); window.CSS.highlights.set('wap-achou', h); } catch (e) {}
    psVai(pq.achados.length - 1);
  }
  function psFechaPesquisa(){ psLimpaBusca(); psTodos('[data-wap-pesq]', psTira); }
  function psAbrePesquisa(){
    var wrap = document.querySelector('.conversation-details-wrap'); if (!wrap) return;
    var f = document.querySelector('section > div.max-w-sm.fixed button[aria-label=Fechar]'); if (f && !desktop() && f.click) f.click();
    var bar = wrap.querySelector('[data-wap-pesq]');
    if (!bar) {
      bar = psNo('div'); bar.setAttribute('data-wap-pesq', '');
      var pill = psNo('div', 'pill'), fecha = psNo('button'), inp = psNo('input'), cont = psNo('small'), sobe = psNo('button'), desce = psNo('button');
      fecha.type = 'button'; fecha.setAttribute('data-a', 'fecha'); fecha.title = 'Fechar'; fecha.setAttribute('aria-label', 'Fechar a pesquisa');
      inp.type = 'search'; inp.placeholder = 'Pesquisar...'; inp.setAttribute('enterkeyhint', 'search'); inp.setAttribute('aria-label', 'Pesquisar nesta conversa');
      sobe.type = 'button'; sobe.setAttribute('data-a', 'sobe'); sobe.title = 'Anterior'; sobe.setAttribute('aria-label', 'Resultado anterior');
      desce.type = 'button'; desce.setAttribute('data-a', 'desce'); desce.title = 'Próximo'; desce.setAttribute('aria-label', 'Próximo resultado');
      cont.setAttribute('role', 'status');
      pill.appendChild(fecha); pill.appendChild(inp); pill.appendChild(cont); pill.appendChild(sobe); pill.appendChild(desce); bar.appendChild(pill);
      inp.addEventListener('input', function(){ psBusca(inp.value); });
      inp.addEventListener('keydown', function(e){ if (e.key === 'Enter') psVai(pq.atual + (e.shiftKey ? 1 : -1)); });
      fecha.addEventListener('click', psFechaPesquisa);
      sobe.addEventListener('click', function(){ psVai(pq.atual - 1); });
      desce.addEventListener('click', function(){ psVai(pq.atual + 1); });
      wrap.appendChild(bar);
    }
    var campo = bar.querySelector('input'); if (campo && campo.focus) campo.focus();
  }
  function psLupa(){
    var acoes = document.querySelector('[data-wap-cab] .actions--container');
    if (acoes && acoes.parentElement && !acoes.parentElement.querySelector('[data-wap-lupa]')) { var b = psNo('button'); b.type = 'button'; b.setAttribute('data-wap-lupa', ''); b.title = 'Pesquisar nesta conversa'; b.setAttribute('aria-label', 'Pesquisar nesta conversa'); b.addEventListener('click', psAbrePesquisa); acoes.parentElement.insertBefore(b, acoes); }
    var bt = !desktop() && document.querySelector('section > div.max-w-sm.fixed div.w-full:has(> span > button > .i-ph-chat-circle-dots)');
    if (bt && !bt.querySelector('[data-wap-bt=pesq]')) {
      var p = psNo('button'); p.type = 'button'; p.setAttribute('data-wap-bt', 'pesq'); p.setAttribute('aria-label', 'Pesquisar');
      p.addEventListener('click', function(ev){ ev.preventDefault(); ev.stopPropagation(); psAbrePesquisa(); });
      var ed = bt.querySelector('button:has(.i-ph-pencil-simple)'); if (ed) bt.insertBefore(p, ed); else bt.appendChild(p);
    }
  }
  // teclado (chamada pelo ouvinte que o modo já tinha): o Esc só fecha a pesquisa quando o foco está DENTRO dela; em qualquer outro lugar segue para o Chatwoot. Devolve true quando tratou a tecla
  function pesquisaTeclado(e){
    if (!visualWap() || e.key !== 'Escape') return false;
    var bar = document.querySelector('[data-wap-pesq]'), t = e.target;
    if (!bar || !t || !t.closest || !t.closest('[data-wap-pesq]')) return false;
    e.preventDefault(); e.stopImmediatePropagation(); psFechaPesquisa(); return true;
  }

  // ── o laço (1 s): liga, mantém e desfaz ──
  function limparPesquisa(){
    psFechaPesquisa(); psTodos('[data-wap-lupa],[data-wap-bt=pesq]', psTira);
    pq.conv = null;
  }
  function atualizarPesquisa(){
    if (!visualWap()) { if (psAtivo) { psAtivo = false; limparPesquisa(); } return; }
    psAtivo = true;
    try { psLupa(); } catch (e) {}
    var id = psConvId(); if (id !== pq.conv) { pq.conv = id; try { psFechaPesquisa(); } catch (e) {} }
  }
`;

/** O que entra no `menu.js` no lugar de `__PESQUISA__`: as funções puras (`LP`) e a cola com o DOM. */
export const logicaPesquisaJs = () => `var LP = (function(){${LOGICA_PESQUISA_JS}})();\n${GLUE_PESQUISA_JS}`;
