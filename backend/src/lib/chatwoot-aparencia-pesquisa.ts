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
const F = 'var(--dd-wa-fonte)';
const svg = (d: string, cor = '#54656f', w = 2) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='${cor}' stroke-width='${w}' stroke-linecap='round' stroke-linejoin='round'>${d}</svg>`)}")`;
const VOLTA = (cor: string) => svg("<path d='M19 12H5'/><path d='m12 19-7-7 7-7'/>", cor);
// Cabeçalho em computador: a barra Etapa/Tarefas é position:absolute e ancora pela direita da conversa (right:180px em chatwoot-modo-whatsapp.ts, conta feita só para o grupo Resolver/Arquivar).
// A lupa é irmã à esquerda desse grupo e a conta não a conhecia: o «Tarefas» a cobria (medido em produção, #655). A barra precisa terminar FOLGA px antes da borda esquerda da lupa.
// A largura do grupo VARIA (conversa arquivada: «Desarquivar» é ~23 px mais largo que «Arquivar»; resolvida: «Reabrir»), então um número fixo não serve: o JS (psBarra) mede a caixa real da lupa
// e grava --dd-wa-lupa-dir na conversa; a regra usa essa medida e, no instante antes da 1ª medida, o padrão abaixo (grupo de 172 px).
// Na linha própria (data-dd-wa-cab-linha: celular, tablet, conversa estreita) a barra não é absoluta e nada muda. Em «Atual» esta CSS e esta medida nem existem (tudo escopado em html[data-dd-wap]).
const LUPA_LADO = 40, LUPA_VAO = 8, TAREFAS_FOLGA = 6, GRUPO_PADRAO = 172, AR_DIREITA = 16;
const BARRA_DIR_PADRAO = AR_DIREITA + GRUPO_PADRAO + LUPA_VAO + LUPA_LADO + TAREFAS_FOLGA;
const LUPA = "<circle cx='11' cy='11' r='7'/><path d='m20 20-3.5-3.5'/>";

export const CSS_PESQUISA = `
${P} [data-wap-lupa]{width:${LUPA_LADO}px;height:${LUPA_LADO}px;border:0;border-radius:50%;background:transparent;cursor:pointer;display:grid;place-items:center}
${P} [data-wap-lupa]::before{content:"";width:20px;height:20px;background:#54656f;-webkit-mask:${svg(LUPA, 'black')} center/20px no-repeat;mask:${svg(LUPA, 'black')} center/20px no-repeat}
${P} [data-wap-lupa]:hover{background:rgba(11,20,26,.06)}
${P}:not([data-dd-wa-cab-linha]) .conversation-details-wrap:has([data-wap-lupa])>div.border-b.h-10{right:var(--dd-wa-lupa-dir,${BARRA_DIR_PADRAO}px)}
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
${P} [data-wap-busca-esconde]{display:none!important}
/* celular (22/12): as 4 abas da busca quebram em 2 linhas, sem rolar de lado; a faixa deslizante e os risquinhos saem, a aba ativa fica verde-clara */
@media (max-width:767px){ ${P} [data-wap-busca-abas]{flex-wrap:wrap!important;height:auto!important;width:100%!important;gap:4px!important;padding:3px!important} ${P} [data-wap-busca-abas] > div{display:none!important} ${P} [data-wap-busca-abas] > button{flex:1 1 auto;justify-content:center;min-height:44px;transform:none!important} ${P} [data-wap-busca-abas] > button[class*="text-n-blue-11"]{background:#d9fdd3!important;color:#111b21!important;font-weight:600} }
}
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
  // um trecho do texto JUNTO de um balão (que pode vir partido em vários nós, como «avali<b>ação</b>») vira começo e fim em nós de verdade.
  // partes: [{ ini, len, real }] na ordem do texto (real = false é uma quebra posta entre blocos, que nunca é achada). Devolve { a, ao, b, bo } (índice da parte e posição dentro dela) ou null.
  function ondeCai(partes, ini, fim){
    var a = -1, b = -1, i, p;
    for (i = 0; i < partes.length; i++) { p = partes[i]; if (p.real && a < 0 && ini >= p.ini && ini < p.ini + p.len) a = i; if (p.real && fim > p.ini && fim <= p.ini + p.len) b = i; }
    if (a < 0 || b < 0 || b < a) return null;
    return { a: a, ao: ini - partes[a].ini, b: b, bo: fim - partes[b].ini };
  }
  // quanto a barra Etapa/Tarefas recua da borda direita da conversa para o «Tarefas» terminar «folga» px antes da lupa («» quando a lupa não tem caixa na tela: escondida ou sem medida)
  function direitaBarra(dirConversa, esqLupa, largLupa, folga){
    if (!(largLupa > 0) || !(dirConversa > esqLupa)) return '';
    return Math.round(dirConversa - esqLupa + folga) + 'px';
  }
  // ── a PÁGINA de busca do Chatwoot (/search): textos em português correto. «8 days ago» -> «há 8 dias»; «Nenhum contatos foi encontrado para a consulta 'x'» -> «Nenhum contato encontrado para «x»» ──
  var BUSCA_NENHUM = { contatos: 'Nenhum contato encontrado', contato: 'Nenhum contato encontrado', messagem: 'Nenhuma mensagem encontrada', mensagem: 'Nenhuma mensagem encontrada', mensagens: 'Nenhuma mensagem encontrada', conversas: 'Nenhuma conversa encontrada', conversa: 'Nenhuma conversa encontrada' };
  function textoDaBusca(t){
    var s = tira(t), m;
    if ((m = s.match(/^Nenhum[a]? (\S+) foi encontrad[oa] para a consulta '(.*)'$/))) { var f = BUSCA_NENHUM[m[1].toLowerCase()]; return f ? f + ' para «' + m[2] + '»' : null; }
    if (s === 'Messagem') return 'Mensagens';
    return tempoRelativo(s);
  }
  // «há 8 dias», «há cerca de 1 mês», «há mais de 1 ano», «há quase 2 anos», «há menos de 1 minuto» (as formas do Chatwoot em inglês: «8 days ago», «about 1 month ago», «over 1 year ago», «almost 2 years ago», «less than a minute ago»).
  // A frase pode vir no meio de um texto («atualizado about 1 month ago»): só ela é trocada, o resto fica. Texto comprido (mensagem de paciente) nunca é tocado.
  var UNIDADE_PT = { second: ['segundo', 'segundos'], minute: ['minuto', 'minutos'], hour: ['hora', 'horas'], day: ['dia', 'dias'], week: ['semana', 'semanas'], month: ['mês', 'meses'], year: ['ano', 'anos'] };
  var QUALIFICA_PT = { about: 'cerca de ', over: 'mais de ', almost: 'quase ', 'less than': 'menos de ' };
  var TEMPO_EN = /\b(?:(about|over|almost|less than)\s+)?(a|an|\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago\b/gi;
  function tempoRelativo(t){
    if (String(t).length > 60) return null;
    var s = String(t), r;
    if (/^just now$/i.test(s)) return 'agora';
    if (/^a few seconds ago$/i.test(s)) return 'há instantes';
    if (/^yesterday$/i.test(s)) return 'ontem';
    if (/^today$/i.test(s)) return 'hoje';
    r = s.replace(TEMPO_EN, function(todo, q, n, u){
      var num = /^an?$/i.test(n) ? 1 : Number(n), un = UNIDADE_PT[u.toLowerCase()];
      return 'há ' + (q ? QUALIFICA_PT[q.toLowerCase()] : '') + num + ' ' + (num === 1 ? un[0] : un[1]);
    });
    return r === s ? null : r;
  }
  function volta(i, n){ return n > 0 ? ((i % n) + n) % n : -1; }
  function rotuloAchado(i, n, tem){ return n > 0 ? (i + 1) + ' de ' + n : (tem ? 'nada' : ''); }
  return { textoDaBusca: textoDaBusca, tira: tira, semAcento: semAcento, acharTrechos: acharTrechos, ondeCai: ondeCai, direitaBarra: direitaBarra, volta: volta, rotuloAchado: rotuloAchado };
`;

/**
 * A cola com o DOM. Entra no MESMO bloco do modo (`__PESQUISA__`), por isso usa `visualWap()` e `desktop()`. Regras que cumpre (e o teste confere):
 * só roda com html[data-dd-wap]; sem ele desfaz o que criou; nenhuma escrita no Chatwoot, nenhum observador, nenhum timer, nenhum ouvinte novo no documento, nada de innerHTML.
 */
export const GLUE_PESQUISA_JS = String.raw`
  // ── PESQUISA NA CONVERSA da aparência «WhatsApp Web»: lupa, pílula, setas e destaque pela CSS Custom Highlight API ──
  var psAtivo = false, pq = { achados: [], atual: -1, conv: null, t: null, sig: '', foco: null };
  function psNo(tag, cls, texto){ var e = document.createElement(tag); if (cls) e.className = cls; if (texto != null) e.textContent = texto; return e; }
  function psFlag(e, a, on){ if (e.hasAttribute(a) !== !!on) { if (on) e.setAttribute(a, ''); else e.removeAttribute(a); } }
  function psTira(e){ if (e && e.parentNode) e.parentNode.removeChild(e); }
  function psTodos(sel, f){ var ns = document.querySelectorAll(sel); for (var i = 0; i < ns.length; i++) f(ns[i]); }
  function psConvId(){ var m = String(location.pathname).match(/\/conversations\/(\d+)/); return m ? Number(m[1]) : null; }
  // só conta o que aparece de verdade na tela: a nota de transcrição que a bolha esconde e os registros escondidos pelo modo não têm caixa (getClientRects vazio) e nunca são achados
  function psVisivel(e){ return !!e && !!e.getClientRects && e.getClientRects().length > 0; }
  var PS_BLOCO = 'p,li,div,pre,blockquote,h1,h2,h3,h4,h5,h6,td,tr';
  // os textos visíveis de um balão, em ordem, juntos num texto só (a palavra partida por negrito continua inteira); entre blocos diferentes entra uma quebra
  function psPartes(raiz){
    var partes = [], txt = '', w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT), nd, antes = null;
    while ((nd = w.nextNode())) {
      // <br> (quebra de linha dentro do mesmo balão) vale como espaço: «olá<br>mundo» acha «olá mundo» e nunca «olámundo»; é uma quebra, não texto (nunca é achada)
      if (nd.nodeType === 1) { if (nd.nodeName === 'BR' && psVisivel(nd.parentElement) && partes.length) { partes.push({ nd: null, ini: txt.length, len: 1, real: false }); txt += ' '; } continue; }
      var pe = nd.parentElement; if (!pe || !psVisivel(pe)) continue;
      var v = String(nd.nodeValue == null ? '' : nd.nodeValue); if (!v) continue;
      var bl = pe.closest ? pe.closest(PS_BLOCO) : null;
      if (partes.length && bl !== antes) { partes.push({ nd: null, ini: txt.length, len: 1, real: false }); txt += '\n'; }
      partes.push({ nd: nd, ini: txt.length, len: v.length, real: true }); txt += v; antes = bl;
    }
    return { partes: partes, txt: txt };
  }
  // muda quando chega (ou muda) uma mensagem: com a pesquisa aberta, o laço de 1 s refaz a busca
  function psAssinatura(){ var u = document.querySelector('ul.conversation-panel'); return u ? (u.childElementCount + ':' + String(u.textContent || '').length) : ''; }
  function psLimpaBusca(){ try { window.CSS.highlights.delete('wap-achou'); window.CSS.highlights.delete('wap-atual'); } catch (e) {} pq.achados = []; pq.atual = -1; }
  function psVai(i, semRolar){
    var bar = document.querySelector('[data-wap-pesq]'), cont = bar && bar.querySelector('small'), inp = bar && bar.querySelector('input'), tem = !!(inp && LP.tira(inp.value));
    if (!pq.achados.length) { if (cont) cont.textContent = LP.rotuloAchado(0, 0, tem); return; }
    pq.atual = LP.volta(i, pq.achados.length);
    try { var h = new Highlight(); h.add(pq.achados[pq.atual]); window.CSS.highlights.set('wap-atual', h); } catch (e) {}
    var el = pq.achados[pq.atual].startContainer.parentElement; if (el && el.scrollIntoView && !semRolar) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (cont) cont.textContent = LP.rotuloAchado(pq.atual, pq.achados.length, tem);
  }
  function psBusca(q, manter){
    var velho = pq.atual; psLimpaBusca(); pq.sig = psAssinatura();
    var bar = document.querySelector('[data-wap-pesq]'); if (!bar) return;
    var cont = bar.querySelector('small'), qq = LP.tira(q); psFlag(bar, 'data-tem', !!LP.semAcento(qq));
    if (!LP.semAcento(qq)) { if (cont) cont.textContent = ''; return; }
    var lista = document.querySelectorAll('ul.conversation-panel .prose, ul.conversation-panel [data-wap-tr]');
    for (var i = 0; i < lista.length; i++) {
      if (!psVisivel(lista[i])) continue;
      var pt = psPartes(lista[i]); if (!pt.txt) continue;
      var ts = LP.acharTrechos(pt.txt, qq);
      for (var k = 0; k < ts.length; k++) {
        var o = LP.ondeCai(pt.partes, ts[k].ini, ts[k].fim); if (!o) continue;
        try { var r = new Range(); r.setStart(pt.partes[o.a].nd, o.ao); r.setEnd(pt.partes[o.b].nd, o.bo); pq.achados.push(r); } catch (e) {} // um trecho que não cabe no nó é pulado, nunca derruba a busca
      }
    }
    try { var h = new Highlight(); for (var j = 0; j < pq.achados.length; j++) h.add(pq.achados[j]); window.CSS.highlights.set('wap-achou', h); } catch (e) {}
    if (manter && velho >= 0 && pq.achados.length) psVai(Math.min(velho, pq.achados.length - 1), true); // mensagem nova com a pesquisa aberta: fica no mesmo achado, sem rolar a tela
    else psVai(pq.achados.length - 1);
  }
  function psParaEspera(){ if (pq.t) { clearTimeout(pq.t); pq.t = null; } }
  // devolverFoco: SÓ quando a própria pessoa fecha (botão de voltar ou Esc). Na troca de conversa e na limpeza do modo o foco NÃO volta: a atendente já pode estar
  // digitando a resposta no campo e puxar o foco para a lupa lhe tira o texto (e o Enter reabriria a pesquisa)
  function psFechaPesquisa(devolverFoco){
    psParaEspera(); psLimpaBusca();
    var tinha = document.querySelector('[data-wap-pesq]'); psTodos('[data-wap-pesq]', psTira);
    var f = pq.foco; pq.foco = null; if (devolverFoco === true && tinha && f && f.focus && f.parentNode) { try { f.focus(); } catch (e) {} } // devolve o foco a quem abriu a pesquisa
  }
  function psAbrePesquisa(){
    var wrap = document.querySelector('.conversation-details-wrap'); if (!wrap) return;
    if (!document.querySelector('[data-wap-pesq]')) pq.foco = document.activeElement || null;
    pq.conv = psConvId(); // a conversa de quem abriu: o laço de 1 s não fecha a pesquisa recém-aberta só porque ainda não tinha visto a troca de conversa
    // no celular a tela do contato cobre a conversa: o «x» dela (pelo ícone, não pelo texto, que muda de idioma) a fecha. O Chatwoot grava essa preferência do painel no perfil de quem usa
    var f = document.querySelector('section > div.max-w-sm.fixed .h-12.border-b button:has(.i-lucide-x)'); if (f && !desktop() && f.click) f.click();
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
      // espera ~150 ms depois da última tecla antes de buscar (conversa grande trava a cada tecla); campo vazio limpa na hora
      inp.addEventListener('input', function(){ psParaEspera(); if (!LP.semAcento(LP.tira(inp.value))) { psBusca(inp.value); return; } pq.t = setTimeout(function(){ pq.t = null; psBusca(inp.value); }, 150); });
      inp.addEventListener('keydown', function(e){ if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { if (pq.t) { psParaEspera(); psBusca(inp.value); return; } psVai(pq.atual + (e.shiftKey ? 1 : -1)); } });
      fecha.addEventListener('click', function(){ psFechaPesquisa(true); });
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
    e.preventDefault(); e.stopImmediatePropagation(); psFechaPesquisa(true); return true;
  }

  // ── o laço (1 s): liga, mantém e desfaz ──
  // a medida da barra Etapa/Tarefas (computador): depois de a lupa existir, mede a caixa REAL dela e grava --dd-wa-lupa-dir na conversa; refaz a cada volta do laço (troca de conversa,
  // arquivar/desarquivar, resolver/reabrir e redimensionar mudam a largura do grupo Resolver/Arquivar e, com ela, a posição da lupa). Devolve true quando a medida MUDOU (o laço então refaz a Etapa)
  function psBarra(){
    var w = document.querySelector('.conversation-details-wrap'); if (!w || !w.style) return false;
    var l = w.querySelector('[data-wap-lupa]'), v = '';
    if (l && !document.documentElement.hasAttribute('data-dd-wa-cab-linha')) { var rw = w.getBoundingClientRect(), rl = l.getBoundingClientRect(); v = LP.direitaBarra(rw.right, rl.left, rl.width, ${TAREFAS_FOLGA}); }
    if ((w.style.getPropertyValue('--dd-wa-lupa-dir') || '') === v) return false;
    if (v) w.style.setProperty('--dd-wa-lupa-dir', v); else w.style.removeProperty('--dd-wa-lupa-dir');
    return true;
  }
  // ── a página de busca (/search): troca o texto em inglês/errado e esconde a aba e a seção «Artigos» (a central de ajuda não serve para achar paciente). Só texto e atributo; o que mudou volta ao que era ao sair do modo ──
  var psBuscaNos = [];
  function psEhBusca(){ return /\/search(\/|$|\?)/.test(String(location.pathname)); }
  function psBuscaTrocar(){
    var raiz = document.querySelector('main') || document.body, w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT, null), n, l = [], i;
    while ((n = w.nextNode())) { if (n.parentElement && /^(SCRIPT|STYLE|NOSCRIPT)$/.test(n.parentElement.tagName)) continue; if (LP.tira(n.nodeValue)) l.push(n); }
    for (i = 0; i < l.length; i++) {
      var v = String(l[i].nodeValue), novo = LP.textoDaBusca(v); if (novo === null || LP.tira(v) === novo) continue;
      if (l[i].__psDepois === undefined || l[i].__psDepois !== v) { l[i].__psAntes = v; if (psBuscaNos.indexOf(l[i]) < 0) psBuscaNos.push(l[i]); }
      // função no replace: «$&» e afins no texto nunca viram padrão de troca
      l[i].__psDepois = v.replace(LP.tira(v), function(){ return novo; }); l[i].nodeValue = l[i].__psDepois;
    }
    // a aba «Artigos» (a última da faixa) e a seção «Artigos» dos resultados
    var abas = document.querySelectorAll('main button');
    for (i = 0; i < abas.length; i++) {
      if (LP.tira(abas[i].textContent) !== 'Artigos') continue;
      var irmaos = [], k, f = abas[i].parentElement ? abas[i].parentElement.children : []; for (k = 0; k < f.length; k++) if (f[k].tagName === 'BUTTON') irmaos.push(f[k]);
      if (irmaos[irmaos.length - 1] !== abas[i]) continue;
      psFlag(abas[i], 'data-wap-busca-esconde', true); var ant = abas[i].previousElementSibling; if (ant && !LP.tira(ant.textContent)) psFlag(ant, 'data-wap-busca-esconde', true);
    }
    // a faixa das abas (ela é o pai do botão «Todos os resultados»): marca para o CSS do celular quebrar em 2 linhas
    for (i = 0; i < abas.length; i++) if (LP.tira(abas[i].textContent) === 'Todos os resultados' && abas[i].parentElement) { psFlag(abas[i].parentElement, 'data-wap-busca-abas', true); break; }
    var secoes = document.querySelectorAll('main section');
    for (i = 0; i < secoes.length; i++) { var h = secoes[i].querySelector(':scope > div h3'); if (h && LP.tira(h.textContent) === 'Artigos') psFlag(secoes[i], 'data-wap-busca-esconde', true); }
  }
  function psBuscaDesfaz(){
    for (var i = 0; i < psBuscaNos.length; i++) { var no = psBuscaNos[i]; if (no.__psAntes !== undefined && no.nodeValue === no.__psDepois) no.nodeValue = no.__psAntes; no.__psAntes = undefined; no.__psDepois = undefined; }
    psBuscaNos = []; psTodos('[data-wap-busca-esconde],[data-wap-busca-abas]', function(e){ e.removeAttribute('data-wap-busca-esconde'); e.removeAttribute('data-wap-busca-abas'); });
  }
  function limparPesquisa(){
    try { psBuscaDesfaz(); } catch (e) {}
    psFechaPesquisa(false); psTodos('[data-wap-lupa],[data-wap-bt=pesq]', psTira);
    psTodos('.conversation-details-wrap', function(w){ if (w.style && w.style.removeProperty) w.style.removeProperty('--dd-wa-lupa-dir'); });
    pq.conv = null;
  }
  function atualizarPesquisa(){
    if (!visualWap()) { if (psAtivo) { psAtivo = false; limparPesquisa(); } return; }
    psAtivo = true;
    var mudou = false;
    try { psLupa(); } catch (e) {}
    try { if (psEhBusca()) psBuscaTrocar(); else if (psBuscaNos.length) psBuscaDesfaz(); } catch (e) {}
    try { mudou = psBarra(); } catch (e) {}
    var id = psConvId(); if (id !== pq.conv) { pq.conv = id; try { psFechaPesquisa(false); } catch (e) {} }
    try { // pesquisa aberta e chegou mensagem (ou a transcrição entrou no balão): refaz a busca sem esperar a próxima tecla
      var bar = document.querySelector('[data-wap-pesq]'), inp = bar && bar.querySelector('input');
      if (inp && !pq.t && LP.semAcento(LP.tira(inp.value)) && psAssinatura() !== pq.sig) psBusca(inp.value, true);
    } catch (e) {}
    return mudou;
  }
`;

/** O que entra no `menu.js` no lugar de `__PESQUISA__`: as funções puras (`LP`) e a cola com o DOM. */
export const logicaPesquisaJs = () => `var LP = (function(){${LOGICA_PESQUISA_JS}})();\n${GLUE_PESQUISA_JS}`;
