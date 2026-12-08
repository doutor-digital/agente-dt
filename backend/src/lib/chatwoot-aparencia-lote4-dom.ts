/**
 * Aparência «WhatsApp Web» — LOTE 4: a cola com o DOM do Chatwoot (as regras de decisão ficam em `L4`, em chatwoot-aparencia-lote4.ts).
 * Entra no MESMO bloco do modo (`__LOTE4__`), por isso usa `loja()`, `visualWap()` e `desktop()` que já existem lá.
 *
 * Regras que este trecho cumpre (e o teste confere): só roda com a escolha «WhatsApp Web» (html[data-dd-wap]); sem ela desfaz o que marcou;
 * nenhuma escrita no Chatwoot (só leitura da loja, um GET de anexos e cliques que um humano faria); nenhum observador e nenhum timer novo
 * (roda no laço de 1 s que já existe; o que precisa de resposta rápida usa o ouvinte que já existia ou `requestAnimationFrame`);
 * nenhum ouvinte novo no documento (os de toque ficam no próprio painel da conversa); nada de innerHTML.
 */
export const GLUE_LOTE4_JS = String.raw`
  // ── LOTE 4 da aparência «WhatsApp Web»: chips, não lidas, mídia/visor/galeria, pesquisa, menus enxutos, ⌄, arrastar, «/» e tema escuro ─────────
  var l4Ativo = false, l4 = { snap: {}, sepConv: null, sepN: 0, rolarSep: false, tituloMexido: false, anexos: {}, anexosEm: {}, pedindo: {}, somAtual: null, achados: [], atual: -1, convPesq: null, chevAlvo: null, chev: null, ic: null, toque: null, escuroPorNos: false, foco: null };
  var L4_CHIPS = [['tudo', 'Tudo'], ['nl', 'Não lidas'], ['esp', 'Esperando'], ['sof', 'Sofia']];
  function l4No(tag, cls, texto){ var e = document.createElement(tag); if (cls) e.className = cls; if (texto != null) e.textContent = texto; return e; }
  function l4Flag(e, a, on){ if (e.hasAttribute(a) !== !!on) { if (on) e.setAttribute(a, ''); else e.removeAttribute(a); } }
  function l4Tira(e){ if (e && e.parentNode) e.parentNode.removeChild(e); }
  function l4Todos(sel, f){ var ns = document.querySelectorAll(sel); for (var i = 0; i < ns.length; i++) f(ns[i]); }
  function l4Trim(s){ return String(s == null ? '' : s).replace(/^\s+|\s+$/g, ''); }
  function l4Conta(){ var m = String(location.pathname).match(/\/accounts\/(\d+)/); return m ? m[1] : null; }
  function l4ConvId(){ var m = String(location.pathname).match(/\/conversations\/(\d+)/); return m ? Number(m[1]) : null; }
  function l4Convs(){ var s = loja(); return (s && s.getters && s.getters.getAllConversations) || []; }
  function l4Msgs(){ var s = loja(), c = s && s.getters && s.getters.getSelectedChat; return (c && c.messages) || []; }
  function l4Seguro(f){ try { f(); } catch (e) {} }
  function l4Botao(e){ e.setAttribute('role', 'button'); e.setAttribute('tabindex', '0'); e.addEventListener('keydown', function(ev){ if (ev && (ev.key === 'Enter' || ev.key === ' ')) { if (ev.preventDefault) ev.preventDefault(); e.click(); } }); return e; }
  function l4Url(u){ return 'url("' + String(u || '').replace(/"/g, '%22').replace(/\\/g, '%5C').replace(/[\r\n]/g, '') + '")'; }

  // ── chips Tudo · Não lidas · Esperando · Sofia (no lugar de Minhas/Não atribuídas/Todos) ──
  function l4Filtro(f){
    var h = document.documentElement; if (f === 'tudo') h.removeAttribute('data-wap-f'); else h.setAttribute('data-wap-f', f);
    var bs = document.querySelectorAll('[data-wap-chips] button'); for (var i = 0; i < bs.length; i++) l4Flag(bs[i], 'data-on', bs[i].getAttribute('data-f') === f);
    // a lista inteira é a aba «Todos» do Chatwoot (que fica escondida)
    var as = document.querySelectorAll('.conversations-list-wrap > div.border-b[is-compact] li a'), todos = as[2];
    if (todos && String(todos.className).indexOf('text-n-blue-11') < 0 && todos.click) todos.click();
  }
  function l4Chips(){
    var wrap = document.querySelector('.conversations-list-wrap'); if (!wrap) return;
    var ch = wrap.querySelector('[data-wap-chips]');
    if (!ch) {
      var abas = wrap.querySelector(':scope > div.border-b[is-compact]'), fil = document.querySelector('[data-dd-filtro-todas]');
      var ancora = (fil && fil.closest && fil.closest('.conversations-list-wrap > *')) || abas; if (!ancora || !ancora.parentNode) return;
      ch = l4No('div'); ch.setAttribute('data-wap-chips', '');
      L4_CHIPS.forEach(function(x){ var b = l4No('button', '', x[1]); b.type = 'button'; b.setAttribute('data-f', x[0]); b.appendChild(l4No('i')); b.addEventListener('click', function(){ l4Filtro(x[0]); }); ch.appendChild(b); });
      ancora.parentNode.insertBefore(ch, ancora);
      l4Filtro(document.documentElement.getAttribute('data-wap-f') || 'tudo');
    }
    var cs = l4Convs(), porNome = {}, i;
    for (i = 0; i < cs.length; i++) { var nm = l4Trim(((cs[i].meta || {}).sender || {}).name).toLowerCase(); if (nm && !porNome[nm]) porNome[nm] = cs[i]; }
    var n = { nl: 0, esp: 0, sof: 0 }, ls = document.querySelectorAll('.conversations-list .relative.flex.items-start');
    for (i = 0; i < ls.length; i++) {
      var h4 = ls[i].querySelector('h4'), m = L4.marcasDaConversa(h4 ? porNome[l4Trim(h4.textContent).toLowerCase()] : null);
      l4Flag(ls[i], 'data-wap-nl', m.nl); l4Flag(ls[i], 'data-wap-esp', m.esp); l4Flag(ls[i], 'data-wap-sof', m.sof);
      if (m.nl) n.nl++; if (m.esp) n.esp++; if (m.sof) n.sof++;
    }
    var bs = ch.querySelectorAll('button');
    for (i = 0; i < bs.length; i++) { var it = bs[i].querySelector('i'), v = n[bs[i].getAttribute('data-f')], t = v ? String(v) : ''; if (it && it.textContent !== t) it.textContent = t; }
  }
  // «Resolvidas» vira «Arquivadas» só no texto (a ação e o filtro são os mesmos do Chatwoot); o texto original fica guardado para voltar
  var L4_ARQ_SEL = ['.conversations-list-wrap > div:first-child *', '#conversationFilterTeleportTarget *', '[role=menu] *', '[role=listbox] *', '.menu-container *', '.n-dropdown-item *'];
  function l4Arquivadas(){
    // um seletor de cada vez: juntos numa lista com vírgula o navegador gasta ~3 ms por passada; separados, ~0,2 ms
    for (var s = 0; s < L4_ARQ_SEL.length; s++) {
      var fs = document.querySelectorAll(L4_ARQ_SEL[s]);
      for (var i = 0; i < fs.length; i++) {
        var e = fs[i]; if (e.children.length) continue;
        var novo = L4.trocaArquivada(e.textContent); if (!novo) continue;
        if (!e.hasAttribute('data-wap-orig')) e.setAttribute('data-wap-orig', e.textContent);
        e.textContent = novo;
      }
    }
  }
  // ── «N mensagens não lidas» + número na aba ──
  function l4NaoLidas(){
    var cs = l4Convs(), aberta = l4ConvId(), total = 0, i;
    for (i = 0; i < cs.length; i++) { var u = Number(cs[i].unread_count || 0); total += u; if (cs[i].id !== aberta) l4.snap[cs[i].id] = u; }
    var tit = L4.tituloComContagem(document.title, total);
    if (document.title !== tit) { document.title = tit; l4.tituloMexido = true; }
    if (aberta !== l4.sepConv) { l4Todos('[data-wap-naolidas]', l4Tira); l4.sepConv = aberta; l4.sepN = aberta ? (l4.snap[aberta] || 0) : 0; }
    if (!aberta || !l4.sepN) return;
    var sep = document.querySelector('[data-wap-naolidas]');
    if (sep) { if (l4.rolarSep) { l4.rolarSep = false; if (sep.scrollIntoView) sep.scrollIntoView({ block: 'center' }); } return; }
    var ms = document.querySelectorAll('ul.conversation-panel > .message-bubble-container.justify-start'), ent = [];
    for (i = 0; i < ms.length; i++) if (!ms[i].hasAttribute('data-wap-tr-nota')) ent.push(ms[i]);
    var k = L4.posSeparador(ent.length, l4.sepN), alvo = k >= 0 ? ent[k] : null; if (!alvo || !alvo.parentNode) return;
    var li = l4No('li'); li.setAttribute('data-wap-naolidas', ''); li.appendChild(l4No('span', '', L4.textoNaoLidas(l4.sepN)));
    alvo.parentNode.insertBefore(li, alvo); l4.rolarSep = true;
  }

  // ── mídia: cartão na tela do contato, visor em tela cheia e galeria (versão 1) ──
  function l4Anexos(id){
    if (l4.pedindo[id]) return;
    var ax = window.axios, conta = l4Conta(); if (!ax || !ax.get || !conta) { l4.anexos[id] = []; l4.anexosEm[id] = Date.now(); return; }
    l4.pedindo[id] = true;
    ax.get('/api/v1/accounts/' + conta + '/conversations/' + id + '/attachments').then(function(r){
      var d = r && r.data, l = (d && (d.payload || d)) || [];
      l4.anexos[id] = Array.isArray(l) ? l.slice().reverse() : []; l4.anexosEm[id] = Date.now(); l4.pedindo[id] = false; // o mais recente primeiro
    }).catch(function(){ if (!l4.anexos[id]) l4.anexos[id] = []; l4.anexosEm[id] = Date.now(); l4.pedindo[id] = false; });
  }
  function l4Tile(a, i){
    var t = a.file_type === 'image' ? 'image' : a.file_type === 'video' ? 'video' : a.file_type === 'audio' ? 'audio' : 'doc', e = l4No('a');
    e.setAttribute('data-i', String(i)); e.setAttribute('data-tipo', t); l4Botao(e);
    if (t === 'image') e.style.backgroundImage = l4Url(a.thumb_url || a.data_url);
    else if (t === 'audio') { e.appendChild(document.createTextNode('♪')); e.appendChild(l4No('span', '', 'áudio')); }
    else if (t === 'doc') { e.appendChild(document.createTextNode('📄')); e.appendChild(l4No('span', '', L4.extDe(a))); }
    return e;
  }
  function l4Midia(){
    var id = l4ConvId(), pn = document.querySelector('section > div.max-w-sm.fixed'), cab = pn && pn.querySelector('[channel-type]'), el = pn && pn.querySelector('[data-wap-midia]');
    if (el && el.getAttribute('data-conv') !== String(id)) { l4Tira(el); el = null; }
    if (!cab || !id) return;
    var dado = l4.anexos[id];
    if (dado === undefined) { l4Anexos(id); return; }
    if (Date.now() - (l4.anexosEm[id] || 0) > 60000) l4Anexos(id); // atualiza de tempos em tempos; o cartão refaz quando o número muda
    if (el && el.getAttribute('data-n') !== String(dado.length)) { l4Tira(el); el = null; }
    if (el || !dado.length) return;
    var q = L4.indicesDoCartao(dado); if (!q.length) return;
    el = l4No('div'); el.setAttribute('data-wap-midia', ''); el.setAttribute('data-conv', String(id)); el.setAttribute('data-n', String(dado.length));
    var t = l4No('div', 't', 'Mídia, links e docs'), b = l4No('b', '', dado.length + ' ›'); b.setAttribute('data-a', 'tudo'); l4Botao(b); t.appendChild(b); el.appendChild(t);
    var g = l4No('div', 'g'); for (var k = 0; k < q.length; k++) g.appendChild(l4Tile(dado[q[k]], q[k])); el.appendChild(g);
    el.addEventListener('click', function(ev){
      var al = ev.target && ev.target.closest ? ev.target.closest('a[data-i]') : null;
      if (al) { ev.preventDefault(); ev.stopPropagation(); l4Visor(dado, Number(al.getAttribute('data-i'))); return; }
      if (ev.target && ev.target.closest && ev.target.closest('[data-a=tudo]')) { ev.preventDefault(); ev.stopPropagation(); l4Galeria(dado); }
    });
    var ct = pn.querySelector('[data-wap-ct]'); if (ct && ct.parentNode) ct.parentNode.insertBefore(el, ct); else if (cab.parentNode) cab.parentNode.insertBefore(el, cab.nextSibling);
  }
  // o visor e a galeria ficam DENTRO da tela do contato: no celular um toque fora dela fecha a tela (o Chatwoot trata como «clique fora») e a galeria levaria o contato junto
  function l4Raiz(){ return document.querySelector('section > div.max-w-sm.fixed') || document.body; }
  function l4PausaMidia(raiz){ var ms = raiz.querySelectorAll('video,audio'); for (var i = 0; i < ms.length; i++) { try { ms[i].pause(); } catch (e) {} } }
  function l4FechaVisor(){
    var vs = document.querySelectorAll('[data-wap-visor]'); if (!vs.length) return;
    for (var i = 0; i < vs.length; i++) { l4PausaMidia(vs[i]); l4Tira(vs[i]); }
    var f = l4.foco; l4.foco = null; if (f && f.focus && f.parentNode) { try { f.focus(); } catch (e) {} }
  }
  function l4Visor(lista, i0){
    l4FechaVisor(); l4ParaSom();
    l4.foco = document.activeElement || null;
    var v = l4No('div'); v.setAttribute('data-wap-visor', ''); v.setAttribute('role', 'dialog'); v.setAttribute('aria-modal', 'true'); v.setAttribute('aria-label', 'Visualizador de mídia'); l4Flag(v, 'data-um', lista.length < 2);
    var top = l4No('div', 'top'), x = l4No('button'), n = l4No('span', 'n'), dl = l4No('a'), c = l4No('div', 'c'), ant = l4No('button'), prox = l4No('button'), i = i0;
    x.type = 'button'; x.setAttribute('data-a', 'x'); x.setAttribute('aria-label', 'Voltar');
    dl.target = '_blank'; dl.rel = 'noopener'; dl.setAttribute('aria-label', 'Baixar'); dl.title = 'Baixar';
    ant.type = 'button'; ant.setAttribute('data-a', 'ant'); ant.setAttribute('aria-label', 'Anterior'); prox.type = 'button'; prox.setAttribute('data-a', 'prox'); prox.setAttribute('aria-label', 'Próxima');
    top.appendChild(x); top.appendChild(n); top.appendChild(dl); v.appendChild(top); v.appendChild(c); v.appendChild(ant); v.appendChild(prox);
    function mostra(k){
      i = L4.volta(k, lista.length); var a = lista[i], u = a.data_url || ''; l4PausaMidia(c); while (c.firstChild) c.removeChild(c.firstChild);
      var m;
      if (a.file_type === 'image') { m = l4No('img'); m.src = u; m.alt = ''; }
      else if (a.file_type === 'video') { m = l4No('video'); m.src = u; m.controls = true; m.autoplay = true; m.playsInline = true; }
      else if (a.file_type === 'audio') { m = l4No('audio'); m.src = u; m.controls = true; m.autoplay = true; }
      else { m = l4No('a', 'doc', '📄 Abrir documento (' + L4.extDe(a) + ')'); m.href = u; m.target = '_blank'; m.rel = 'noopener'; }
      c.appendChild(m); n.textContent = L4.rotuloVisor(i, lista.length); dl.href = u;
    }
    x.addEventListener('click', l4FechaVisor);
    ant.addEventListener('click', function(){ mostra(i + 1); }); // a lista vem do mais novo para o mais antigo: «anterior» é o mais antigo
    prox.addEventListener('click', function(){ mostra(i - 1); });
    l4Raiz().appendChild(v); mostra(i); x.focus();
  }
  function l4ParaSom(){ var s = l4.somAtual; if (s) { try { s.a.pause(); } catch (e) {} s.b.removeAttribute('data-tocando'); l4.somAtual = null; } }
  function l4FechaGaleria(){ l4ParaSom(); l4Todos('[data-wap-galeria]', l4Tira); }
  function l4LiAudio(a, i, lista){
    var d = l4No('div', 'li'), tc = l4No('button', 'tc'), tx = l4No('div', 'tx'), t = L4.transcricaoDe(l4Msgs(), a.message_id), agora = Date.now();
    d.setAttribute('data-i', String(i)); tc.type = 'button'; tc.setAttribute('data-toca', String(i)); tc.setAttribute('aria-label', 'Tocar áudio');
    tx.appendChild(l4No('b', '', 'Áudio de ' + L4.quemDe(a)));
    tx.appendChild(l4No('small', '', L4.diaRotulo(a.created_at, agora) + ' · ' + L4.horaDe(a.created_at) + (a.file_size ? ' · ' + L4.kbTexto(a.file_size) : '')));
    if (t) tx.appendChild(l4No('i', '', '"' + t + '"'));
    d.appendChild(tc); d.appendChild(tx); return d;
  }
  function l4GaleriaRender(miolo, lista, links, aba){
    l4ParaSom(); while (miolo.firstChild) miolo.removeChild(miolo.firstChild);
    var agora = Date.now(), abas = l4No('div', 'abas'), corpo = l4No('div', 'corpo'), vis = [], aud = [], docs = [], i;
    abas.setAttribute('role', 'tablist');
    [['m', 'Mídia'], ['a', 'Áudios'], ['d', 'Docs'], ['l', 'Links']].forEach(function(x){ var b = l4No('button', '', x[1]); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('data-aba', x[0]); b.setAttribute('aria-selected', x[0] === aba ? 'true' : 'false'); l4Flag(b, 'data-on', x[0] === aba); abas.appendChild(b); });
    for (i = 0; i < lista.length; i++) { if (L4.ehVisual(lista[i])) vis.push(i); else if (L4.ehAudio(lista[i])) aud.push(i); else docs.push(i); }
    function vazio(t){ corpo.appendChild(l4No('div', 'vazio', t)); }
    function porMes(ids, desenha){
      var g = L4.agrupar(ids.map(function(k){ return lista[k]; }), function(a){ return L4.mesRotulo(a.created_at, agora); });
      g.forEach(function(x){ corpo.appendChild(l4No('div', 'mes', x.k)); desenha(x.ids.map(function(j){ return ids[j]; })); });
    }
    if (aba === 'm') {
      if (!vis.length) vazio('Nenhuma foto ou vídeo nesta conversa');
      else porMes(vis, function(ids){ var gr = l4No('div', 'gr'); ids.forEach(function(k){ var a = lista[k], q = l4No('button', 'q'); q.type = 'button'; q.setAttribute('data-i', String(k)); q.setAttribute('data-t', a.file_type); q.setAttribute('aria-label', a.file_type === 'video' ? 'Abrir vídeo' : 'Abrir foto'); if (a.file_type === 'image') q.style.backgroundImage = l4Url(a.thumb_url || a.data_url); else q.style.backgroundColor = '#233138'; gr.appendChild(q); }); corpo.appendChild(gr); });
    } else if (aba === 'a') {
      if (!aud.length) vazio('Nenhum áudio');
      else porMes(aud, function(ids){ ids.forEach(function(k){ corpo.appendChild(l4LiAudio(lista[k], k, lista)); }); });
    } else if (aba === 'd') {
      if (!docs.length) vazio('Nenhum documento nesta conversa');
      docs.forEach(function(k){
        var a = lista[k], d = l4No('div', 'li'), ic = l4No('span', 'ic'), tx = l4No('div', 'tx'); d.setAttribute('data-i', String(k)); ic.setAttribute('data-t', 'doc');
        tx.appendChild(l4No('b', '', 'Documento ' + L4.extDe(a))); tx.appendChild(l4No('small', '', L4.quemDe(a) + ' · ' + L4.diaRotulo(a.created_at, agora) + (a.file_size ? ' · ' + L4.kbTexto(a.file_size) : '')));
        d.appendChild(ic); d.appendChild(tx); corpo.appendChild(d);
      });
    } else {
      if (!links.length) vazio('Nenhum link nesta conversa');
      links.forEach(function(l){
        var d = l4No('a', 'li'), ic = l4No('span', 'ic'), tx = l4No('div', 'tx'); d.href = l.url; d.target = '_blank'; d.rel = 'noopener'; ic.setAttribute('data-t', 'link');
        tx.appendChild(l4No('b', '', l.url.replace(/^https?:\/\//, ''))); tx.appendChild(l4No('small', '', l.quem + ' · ' + L4.diaRotulo(l.created_at, agora)));
        d.appendChild(ic); d.appendChild(tx); corpo.appendChild(d);
      });
    }
    miolo.appendChild(abas); miolo.appendChild(corpo);
  }
  function l4Galeria(lista){
    l4FechaGaleria();
    var g = l4No('div'), top = l4No('div', 'top'), vt = l4No('button', 'vt'), miolo = l4No('div', 'miolo'), links = L4.linksDe(l4Msgs());
    g.setAttribute('data-wap-galeria', ''); g.setAttribute('role', 'dialog'); g.setAttribute('aria-label', 'Mídia, links e docs');
    vt.type = 'button'; vt.setAttribute('aria-label', 'Voltar'); top.appendChild(vt); top.appendChild(l4No('h3', '', 'Mídia, links e docs')); g.appendChild(top); g.appendChild(miolo);
    vt.addEventListener('click', l4FechaGaleria);
    g.addEventListener('click', function(ev){
      var t = ev.target; if (!t || !t.closest) return;
      var ab = t.closest('[data-aba]'); if (ab) { l4GaleriaRender(miolo, lista, links, ab.getAttribute('data-aba')); return; }
      var tc = t.closest('[data-toca]');
      if (tc) {
        ev.preventDefault(); var a = lista[Number(tc.getAttribute('data-toca'))];
        if (l4.somAtual && l4.somAtual.b === tc) { l4ParaSom(); return; }
        l4ParaSom(); var au = new Audio(a.data_url); var p = au.play(); if (p && p.catch) p.catch(function(){});
        tc.setAttribute('data-tocando', ''); au.addEventListener('ended', l4ParaSom); l4.somAtual = { a: au, b: tc }; return;
      }
      var it = t.closest('[data-i]'); if (it && !t.closest('a.li')) { ev.preventDefault(); l4ParaSom(); l4Visor(lista, Number(it.getAttribute('data-i'))); }
    });
    l4GaleriaRender(miolo, lista, links, 'm'); l4Raiz().appendChild(g); vt.focus();
  }
  // Esc fecha o visor, depois a galeria, depois a pesquisa; ← → passam as fotos do visor. Devolve true quando tratou a tecla (chamada pelo ouvinte de teclado que já existia)
  function l4Teclado(e){
    if (!visualWap()) return false;
    var visor = document.querySelector('[data-wap-visor]');
    if (visor && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { var b = visor.querySelector('button[data-a=' + (e.key === 'ArrowLeft' ? 'ant' : 'prox') + ']'); if (b && b.click) { e.preventDefault(); e.stopImmediatePropagation(); b.click(); return true; } return false; }
    if (e.key !== 'Escape') return false;
    if (visor) { e.preventDefault(); e.stopImmediatePropagation(); l4FechaVisor(); return true; }
    if (document.querySelector('[data-wap-galeria]')) { e.preventDefault(); e.stopImmediatePropagation(); l4FechaGaleria(); return true; }
    if (document.querySelector('[data-wap-pesq]')) { e.preventDefault(); e.stopImmediatePropagation(); l4FechaPesquisa(); return true; }
    return false;
  }

  // ── pesquisar na conversa (pílula, setas e destaque pela CSS Custom Highlight API) ──
  function l4LimpaBusca(){ try { window.CSS.highlights.delete('wap-achou'); window.CSS.highlights.delete('wap-atual'); } catch (e) {} l4.achados = []; l4.atual = -1; }
  function l4Vai(i){
    var bar = document.querySelector('[data-wap-pesq]'), cont = bar && bar.querySelector('small'), inp = bar && bar.querySelector('input'), tem = !!(inp && l4Trim(inp.value));
    if (!l4.achados.length) { if (cont) cont.textContent = L4.rotuloAchado(0, 0, tem); return; }
    l4.atual = L4.volta(i, l4.achados.length);
    try { var h = new Highlight(); h.add(l4.achados[l4.atual]); window.CSS.highlights.set('wap-atual', h); } catch (e) {}
    var el = l4.achados[l4.atual].startContainer.parentElement; if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (cont) cont.textContent = L4.rotuloAchado(l4.atual, l4.achados.length, tem);
  }
  function l4Busca(q){
    l4LimpaBusca();
    var bar = document.querySelector('[data-wap-pesq]'); if (!bar) return;
    var cont = bar.querySelector('small'), qq = L4.semAcento(q).replace(/^\s+|\s+$/g, ''); l4Flag(bar, 'data-tem', !!qq);
    if (!qq) { if (cont) cont.textContent = ''; return; }
    var ps = document.querySelectorAll('ul.conversation-panel .prose, ul.conversation-panel [data-wap-tr]');
    for (var i = 0; i < ps.length; i++) {
      var w = document.createTreeWalker(ps[i], NodeFilter.SHOW_TEXT), nd;
      while ((nd = w.nextNode())) { var pos = L4.acharPosicoes(nd.nodeValue, qq); for (var k = 0; k < pos.length; k++) { var r = new Range(); r.setStart(nd, pos[k]); r.setEnd(nd, pos[k] + qq.length); l4.achados.push(r); } }
    }
    try { var h = new Highlight(); for (var j = 0; j < l4.achados.length; j++) h.add(l4.achados[j]); window.CSS.highlights.set('wap-achou', h); } catch (e) {}
    l4Vai(l4.achados.length - 1);
  }
  function l4FechaPesquisa(){ l4LimpaBusca(); l4Todos('[data-wap-pesq]', l4Tira); }
  function l4AbrePesquisa(){
    var wrap = document.querySelector('.conversation-details-wrap'); if (!wrap) return;
    var f = document.querySelector('section > div.max-w-sm.fixed button[aria-label=Fechar]'); if (f && !desktop() && f.click) f.click();
    var bar = wrap.querySelector('[data-wap-pesq]');
    if (!bar) {
      bar = l4No('div'); bar.setAttribute('data-wap-pesq', '');
      var pill = l4No('div', 'pill'), fecha = l4No('button'), inp = l4No('input'), cont = l4No('small'), sobe = l4No('button'), desce = l4No('button');
      fecha.type = 'button'; fecha.setAttribute('data-a', 'fecha'); fecha.title = 'Fechar'; fecha.setAttribute('aria-label', 'Fechar a pesquisa');
      inp.type = 'search'; inp.placeholder = 'Pesquisar...'; inp.setAttribute('enterkeyhint', 'search'); inp.setAttribute('aria-label', 'Pesquisar nesta conversa');
      sobe.type = 'button'; sobe.setAttribute('data-a', 'sobe'); sobe.title = 'Anterior'; sobe.setAttribute('aria-label', 'Resultado anterior');
      desce.type = 'button'; desce.setAttribute('data-a', 'desce'); desce.title = 'Próximo'; desce.setAttribute('aria-label', 'Próximo resultado');
      cont.setAttribute('role', 'status');
      pill.appendChild(fecha); pill.appendChild(inp); pill.appendChild(cont); pill.appendChild(sobe); pill.appendChild(desce); bar.appendChild(pill);
      inp.addEventListener('input', function(){ l4Busca(inp.value); });
      inp.addEventListener('keydown', function(e){ if (e.key === 'Enter') l4Vai(l4.atual + (e.shiftKey ? 1 : -1)); });
      fecha.addEventListener('click', l4FechaPesquisa);
      sobe.addEventListener('click', function(){ l4Vai(l4.atual - 1); });
      desce.addEventListener('click', function(){ l4Vai(l4.atual + 1); });
      wrap.appendChild(bar);
    }
    var campo = bar.querySelector('input'); if (campo && campo.focus) campo.focus();
  }
  function l4Lupa(){
    var acoes = document.querySelector('[data-wap-cab] .actions--container');
    if (acoes && acoes.parentElement && !acoes.parentElement.querySelector('[data-wap-lupa]')) { var b = l4No('button'); b.type = 'button'; b.setAttribute('data-wap-lupa', ''); b.title = 'Pesquisar nesta conversa'; b.setAttribute('aria-label', 'Pesquisar nesta conversa'); b.addEventListener('click', l4AbrePesquisa); acoes.parentElement.insertBefore(b, acoes); }
    var bt = !desktop() && document.querySelector('section > div.max-w-sm.fixed div.w-full:has(> span > button > .i-ph-chat-circle-dots)');
    if (bt && !bt.querySelector('[data-wap-bt=pesq]')) {
      var p = l4No('button'); p.type = 'button'; p.setAttribute('data-wap-bt', 'pesq'); p.setAttribute('aria-label', 'Pesquisar');
      p.addEventListener('click', function(ev){ ev.preventDefault(); ev.stopPropagation(); l4AbrePesquisa(); });
      var ed = bt.querySelector('button:has(.i-ph-pencil-simple)'); if (ed) bt.insertBefore(p, ed); else bt.appendChild(p);
    }
  }

  // ── menus de clique direito enxutos, ⌄ ao passar o mouse, arrastar para responder, «/» ──
  function l4Menus(){
    var cs = document.querySelectorAll('.menu-container');
    for (var i = 0; i < cs.length; i++) {
      var c = cs[i]; if (c.closest && c.closest('.conversations-list')) continue;
      var lbs = c.querySelectorAll('.menu .menu-label'), achou = false;
      for (var k = 0; k < lbs.length; k++) {
        var lb = lbs[k], r = L4.rotuloMenu(lb.hasAttribute('data-wap-orig') ? lb.getAttribute('data-wap-orig') : lb.textContent), item = (lb.closest && lb.closest('.menu')) || lb;
        if (r.acao === 'ocultar') { l4Flag(item, 'data-wap-oculto', true); achou = true; }
        else if (r.acao === 'renomear') { if (!lb.hasAttribute('data-wap-orig')) lb.setAttribute('data-wap-orig', lb.textContent); if (lb.textContent !== r.texto) lb.textContent = r.texto; achou = true; }
      }
      if (!achou) continue;
      l4Flag(c, 'data-wap-ctx', true);
      for (var j = 0; j < c.children.length; j++) { var f = c.children[j]; if (!l4Trim(f.textContent) && f.offsetHeight <= 3 && !f.querySelector('svg,img')) l4Flag(f, 'data-wap-oculto', true); }
    }
  }
  function l4AbreMenu(el){ var r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.right - 16, clientY: r.top + 18, button: 2 })); }
  function l4Chev(){
    if (l4.chev) return l4.chev;
    var b = l4No('button'); b.type = 'button'; b.setAttribute('data-wap-chev', ''); b.setAttribute('aria-label', 'Mais opções');
    b.addEventListener('click', function(ev){ ev.preventDefault(); ev.stopPropagation(); if (l4.chevAlvo) l4AbreMenu(l4.chevAlvo); b.removeAttribute('data-on'); });
    document.body.appendChild(b); l4.chev = b; return b;
  }
  // chamada pelo ouvinte de «mouseover» que já existia
  function sobreBalao(e){
    if (!visualWap() || !desktop()) return;
    var t = e.target; if (!t || !t.closest || (l4.chev && t === l4.chev)) return;
    var b = t.closest('ul.conversation-panel .left-bubble, ul.conversation-panel .right-bubble') || t.closest('.conversations-list .relative.flex.items-start');
    if (!b) { if (l4.chev) l4.chev.removeAttribute('data-on'); l4.chevAlvo = null; return; }
    var ch = l4Chev(), r = b.getBoundingClientRect(), lista = !(b.classList && (b.classList.contains('left-bubble') || b.classList.contains('right-bubble')));
    l4.chevAlvo = b; ch.style.left = Math.round(r.right - (lista ? 40 : 30)) + 'px'; ch.style.top = Math.round(r.top + (lista ? r.height - 36 : 4)) + 'px'; ch.setAttribute('data-on', '');
  }
  function l4Responder(bolha){
    var h = document.documentElement, n = 0;
    l4AbreMenu(bolha); h.setAttribute('data-wap-resp-auto', '');
    function tenta(){
      var its = document.querySelectorAll('.menu-container .menu'), alvo = null;
      for (var i = 0; i < its.length; i++) { var lb = its[i].querySelector('.menu-label'); if (lb && L4.ehResponder(lb.textContent)) { alvo = its[i]; break; } }
      if (alvo) { h.removeAttribute('data-wap-resp-auto'); if (alvo.click) alvo.click(); return; }
      if (++n < 24 && typeof requestAnimationFrame === 'function') { requestAnimationFrame(tenta); return; }
      h.removeAttribute('data-wap-resp-auto'); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    }
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(tenta); else h.removeAttribute('data-wap-resp-auto');
  }
  function l4ToqueIni(ev){
    if (!visualWap() || !ev.touches || ev.touches.length !== 1) { l4.toque = null; return; }
    var b = ev.target && ev.target.closest ? ev.target.closest('.left-bubble, .right-bubble') : null; if (!b) { l4.toque = null; return; }
    l4.toque = { b: b, x: ev.touches[0].clientX, y: ev.touches[0].clientY, dx: 0, dir: '' };
  }
  function l4ToqueMov(ev){
    var q = l4.toque; if (!q || !ev.touches || !ev.touches.length) return;
    var dx = ev.touches[0].clientX - q.x, dy = ev.touches[0].clientY - q.y;
    if (!q.dir) { q.dir = L4.direcaoDoToque(dx, dy); if (!q.dir) return; }
    if (q.dir !== 'h') return;
    q.dx = L4.deslocamento(dx); q.b.setAttribute('data-wap-arrasta', ''); q.b.style.transform = 'translateX(' + q.dx + 'px)';
    if (!l4.ic) { l4.ic = l4No('div'); l4.ic.setAttribute('data-wap-arrasta-ic', ''); document.body.appendChild(l4.ic); }
    var r = q.b.getBoundingClientRect(); l4.ic.style.left = Math.round(r.left - 38) + 'px'; l4.ic.style.top = Math.round(r.top + r.height / 2 - 15) + 'px'; l4.ic.style.opacity = String(L4.opacidadeIcone(q.dx));
  }
  function l4ToqueFim(){
    var q = l4.toque; if (!q) return; l4.toque = null;
    q.b.removeAttribute('data-wap-arrasta'); q.b.style.transform = ''; if (l4.ic) l4.ic.style.opacity = '0';
    if (q.dir === 'h' && L4.respondeAoSoltar(q.dx)) l4Responder(q.b);
  }
  // os ouvintes de toque ficam no próprio painel da conversa (não no documento) e valem só com o visual ligado
  function l4Toque(){
    var pn = document.querySelector('ul.conversation-panel'); if (!pn || pn.hasAttribute('data-wap-touch')) return;
    pn.setAttribute('data-wap-touch', '1');
    pn.addEventListener('touchstart', l4ToqueIni, { passive: true }); pn.addEventListener('touchmove', l4ToqueMov, { passive: true });
    pn.addEventListener('touchend', l4ToqueFim, { passive: true }); pn.addEventListener('touchcancel', l4ToqueFim, { passive: true });
  }
  // respostas rápidas «/»: o atalho em verde (a lista é a do próprio Chatwoot)
  function l4Atalhos(){
    var ins = document.querySelectorAll('input[role=combobox]');
    for (var i = 0; i < ins.length; i++) {
      if (!ins[i].offsetWidth) continue;
      var raiz = ins[i].closest ? ins[i].closest('.rounded-xl') : null; if (!raiz || (raiz.closest && raiz.closest('.conversations-list-wrap'))) continue;
      var sp = raiz.querySelectorAll('li span.font-medium'), tem = false;
      for (var k = 0; k < sp.length; k++) { var ok = L4.ehAtalho(sp[k].textContent); l4Flag(sp[k], 'data-wap-rr-a', ok); if (ok) tem = true; }
      l4Flag(raiz, 'data-wap-rr', tem);
    }
  }

  // ── tema escuro (a escolha fica no navegador; a chave entra no menu do perfil, junto da chave de aparência) ──
  function l4TemaEscolhido(){ try { return localStorage.getItem('dd-wap-tema') === 'escuro'; } catch (e) { return false; } }
  function l4Escuro(on){
    var h = document.documentElement; l4Flag(h, 'data-wap-escuro', on);
    if (on) { if (h.classList && !h.classList.contains('dark')) { h.classList.add('dark'); l4.escuroPorNos = true; } }
    else if (l4.escuroPorNos) { h.classList.remove('dark'); l4.escuroPorNos = false; }
    l4Todos('[data-wap-tema] .seg button', function(b){ l4Flag(b, 'data-on', (b.getAttribute('data-t') === 'escuro') === on); b.setAttribute('aria-pressed', (b.getAttribute('data-t') === 'escuro') === on ? 'true' : 'false'); });
  }
  function l4Tema(){
    var on = l4TemaEscolhido(), h = document.documentElement;
    if (h.hasAttribute('data-wap-escuro') !== on || (on && h.classList && !h.classList.contains('dark'))) l4Escuro(on);
  }
  function l4TemaNoMenu(){
    var li = document.querySelector('li[data-wap-menu]'); if (!li || li.querySelector('[data-wap-tema]')) return;
    var d = l4No('div', 'lin'), seg = l4No('span', 'seg'), on = document.documentElement.hasAttribute('data-wap-escuro');
    d.setAttribute('data-wap-tema', ''); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Tema');
    d.appendChild(l4No('span', 'i-lucide-moon size-4 text-n-slate-11')); d.appendChild(l4No('span', '', 'Tema'));
    [['claro', 'Claro'], ['escuro', 'Escuro']].forEach(function(x){
      var b = l4No('button', '', x[1]); b.type = 'button'; b.setAttribute('data-t', x[0]); l4Flag(b, 'data-on', (x[0] === 'escuro') === on); b.setAttribute('aria-pressed', (x[0] === 'escuro') === on ? 'true' : 'false');
      b.addEventListener('click', function(ev){ if (ev && ev.stopPropagation) ev.stopPropagation(); try { localStorage.setItem('dd-wap-tema', x[0]); } catch (e) {} l4Escuro(x[0] === 'escuro'); });
      seg.appendChild(b);
    });
    d.appendChild(seg); li.appendChild(d);
  }

  // ── o laço (1 s): liga, mantém e desfaz ──
  function l4Limpa(){
    l4FechaVisor(); l4FechaGaleria(); l4FechaPesquisa();
    l4Todos('[data-wap-chips],[data-wap-naolidas],[data-wap-midia],[data-wap-lupa],[data-wap-bt=pesq],[data-wap-chev],[data-wap-arrasta-ic],[data-wap-tema]', l4Tira);
    l4Todos('[data-wap-orig]', function(e){ e.textContent = e.getAttribute('data-wap-orig'); e.removeAttribute('data-wap-orig'); });
    var as = ['data-wap-nl', 'data-wap-esp', 'data-wap-sof', 'data-wap-oculto', 'data-wap-ctx', 'data-wap-rr', 'data-wap-rr-a', 'data-wap-arrasta'];
    for (var i = 0; i < as.length; i++) { var a = as[i]; l4Todos('[' + a + ']', function(e){ e.removeAttribute(a); }); }
    var h = document.documentElement; h.removeAttribute('data-wap-f'); h.removeAttribute('data-wap-resp-auto'); l4Escuro(false);
    if (l4.tituloMexido) { var t = L4.tituloComContagem(document.title, 0); if (document.title !== t) document.title = t; l4.tituloMexido = false; }
    l4.chev = null; l4.ic = null; l4.chevAlvo = null; l4.toque = null; l4.snap = {}; l4.sepConv = null; l4.sepN = 0; l4.convPesq = null;
  }
  function atualizarLote4(){
    if (!visualWap()) { if (l4Ativo) { l4Ativo = false; l4Limpa(); } return; }
    l4Ativo = true;
    l4Seguro(l4Chips); l4Seguro(l4Arquivadas); l4Seguro(l4NaoLidas); l4Seguro(l4Midia); l4Seguro(l4Lupa); l4Seguro(l4Menus); l4Seguro(l4Atalhos); l4Seguro(l4Toque); l4Seguro(l4Tema); l4Seguro(l4TemaNoMenu);
    var id = l4ConvId(); if (id !== l4.convPesq) { l4.convPesq = id; l4Seguro(l4FechaPesquisa); l4Seguro(l4FechaGaleria); l4Seguro(l4FechaVisor); }
  }
`;
