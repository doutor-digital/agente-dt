/**
 * Animações PRÓPRIAS da aparência «WhatsApp Web» (sem biblioteca de terceiros). Só CSS e a API do navegador (WAAPI); nada é gravado, nada é enviado.
 *  1) a lista (virtualizada: cada linha é um div absoluto com `top`) DESLIZA quando uma conversa muda de lugar: transição no `top` de .38 s, desligada por 180 ms enquanto a pessoa rola;
 *  2) troca de conversa: a classe `data-an-entra` fica no <html> por 400 ms e o `.conversation-panel` anima só opacidade (de .35) e transform (6 px), em .26 s.
 *     NÃO usa document.startViewTransition (ela pausa a pintura: o botão Etapa foi medido errado e a ficha do contato apareceu crua);
 *  3) o número que muda (não lidas da lista, abas, filtros) ROLA (WAAPI);
 *  4) onda no toque nos quadradinhos do contato, nos filtros, no menu da etapa e no «Enviar por»;
 *  5) pulso verde no botão «Etapa» depois que a etapa MUDA de verdade (o valor do botão trocou na mesma conversa), não no clique;
 *  6) `prefers-reduced-motion`: nada disso anima.
 * PONTO DE ENCAIXE (sem biblioteca): se a página definir `window.__ddAnimaEncaixe(nome, dados)`, ele é chamado quando a etapa muda («etapa», { de, para, x, y }).
 * O confete e o AutoAnimate (bibliotecas de terceiros) NÃO entram: aguardam a decisão do João.
 */
const P = 'html[data-dd-wap][data-dd-wa]';
const MOLA = 'cubic-bezier(.2,.9,.25,1)';
const LINHA = `${P} .conversations-list div[style*="contain: layout style"][style*="position: absolute"]`;
const ALVOS_ONDA = [`${P} [data-ap-acoes] button`, `${P} [data-fe-barra] button`, `${P} [data-dd-wa-etapa] .menu button`, `${P} [data-dd-via] button`];

export const CSS_ANIMA = `
${LINHA}{transition:top .38s ${MOLA}!important}
${P}[data-an-rolando] .conversations-list div[style*="contain: layout style"][style*="position: absolute"]{transition:none!important}
${P}[data-an-entra] .conversation-panel{animation:ddAnEntra .26s ${MOLA} both}
@keyframes ddAnEntra{from{opacity:.35;transform:translateY(6px)}}
${ALVOS_ONDA.join(',\n')}{position:relative!important;overflow:hidden!important}
${P} .dd-an-onda{position:absolute;border-radius:50%;pointer-events:none;background:currentColor;opacity:.18;transform:scale(0);animation:ddAnOnda .5s ease-out forwards}
@keyframes ddAnOnda{to{transform:scale(2.6);opacity:0}}
${P} [data-dd-wa-etapa] > button.abre[data-an-pulso]{animation:ddAnPulso .7s ${MOLA}}
@keyframes ddAnPulso{0%{box-shadow:0 0 0 0 rgba(0,168,132,.45)}100%{box-shadow:0 0 0 12px rgba(0,168,132,0)}}
@media (prefers-reduced-motion: reduce){
${LINHA}{transition:none!important}
${P}[data-an-entra] .conversation-panel{animation:none}
${P} .dd-an-onda{display:none}
${P} [data-dd-wa-etapa] > button.abre[data-an-pulso]{animation:none}
}
`.trim();

/**
 * Funções puras (testadas com `new Function`):
 *  - idDaConversa(caminho): o número da conversa na rota («/app/accounts/1/conversations/37» → 37), ou null;
 *  - entraConversa(para, de): a conversa de destino é outra conversa? (mesma rota ou rota sem conversa: não anima);
 *  - ehNumero(texto): só dígitos, até 4 («12»); o resto (hora, nome) não rola;
 *  - sentidoDoNumero(antes, depois): 'sobe' (o novo entra por baixo) | 'desce' | '' (igual ou não numérico);
 *  - quadrosDoNumero(sentido): os 2 quadros da animação (WAAPI);
 *  - ondaDe(caixa, x, y): tamanho e posição da onda dentro do botão (o maior lado, centrada no toque);
 *  - mudouEtapa(antes, depois, mesmaConversa): o botão «Etapa» deve pulsar? (valor novo, não vazio, na MESMA conversa e já havia um valor antes);
 *  - etapaGravada(texto, salvando): o valor GRAVADO de fato, ou null enquanto está salvando («gravando…» ou botão travado): quem compara a etapa ignora a leitura.
 */
export const LOGICA_ANIMA_JS = String.raw`
  function idDaConversa(caminho){ var m = /\/conversations\/(\d+)/.exec(String(caminho == null ? '' : caminho)); return m ? Number(m[1]) : null; }
  function entraConversa(para, de){ var a = idDaConversa(para), b = idDaConversa(de); return a !== null && a !== b; }
  function ehNumero(t){ return /^\d{1,4}$/.test(String(t == null ? '' : t).replace(/^\s+|\s+$/g, '')); }
  function sentidoDoNumero(antes, depois){
    if (!ehNumero(antes) || !ehNumero(depois)) return '';
    var a = Number(String(antes).replace(/\s/g, '')), b = Number(String(depois).replace(/\s/g, ''));
    return b > a ? 'sobe' : b < a ? 'desce' : '';
  }
  function quadrosDoNumero(sentido){ return [{ transform: 'translateY(' + (sentido === 'sobe' ? '70%' : '-70%') + ')', opacity: 0 }, { transform: 'none', opacity: 1 }]; }
  function ondaDe(c, x, y){ var d = Math.max(c.width, c.height); return { tamanho: d, left: x - c.left - d / 2, top: y - c.top - d / 2 }; }
  function mudouEtapa(antes, depois, mesmaConversa){ return !!mesmaConversa && !!antes && !!depois && String(antes) !== String(depois); }
  function etapaGravada(texto, salvando){ var t = String(texto == null ? '' : texto).replace(/^[\s:]+|\s+$/g, ''); return salvando || /^gravando/i.test(t) ? null : t; }
  return { idDaConversa: idDaConversa, entraConversa: entraConversa, ehNumero: ehNumero, sentidoDoNumero: sentidoDoNumero, quadrosDoNumero: quadrosDoNumero, ondaDe: ondaDe, mudouEtapa: mudouEtapa, etapaGravada: etapaGravada };
`;

/**
 * A cola com o DOM. Entra no MESMO bloco do modo (`__ANIMA__`). Nada de MutationObserver próprio: o número novo e a etapa nova são vistos na passada
 * (a do laço de 1 s ou a do observador do modo); o gancho da troca de rota é o `router.afterEach` que o modo já liga (chama `anRota`).
 * Os 2 ouvintes do documento (rolagem e toque) só existem enquanto a aparência está ligada.
 */
export const GLUE_ANIMA_JS = String.raw`
  var anAtivo = false, anRolaT = 0, anEntraT = 0, anPulsoT = 0, anNumEl = typeof WeakMap === 'function' ? new WeakMap() : null, anNumChave = {}, anEtapa = { conv: null, v: '' };
  function anReduz(){ try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; } }
  // 1) a lista não desliza enquanto a pessoa rola (linhas que montam e desmontam não deveriam correr)
  function anRolou(e){
    var t = e && e.target; if (!t || !t.closest || !t.closest('.conversations-list-wrap')) return;
    var h = document.documentElement; if (!h.hasAttribute('data-an-rolando')) h.setAttribute('data-an-rolando', '');
    clearTimeout(anRolaT); anRolaT = setTimeout(function(){ h.removeAttribute('data-an-rolando'); }, 180);
  }
  // 2) troca de conversa (chamada pelo router.afterEach do modo): só opacidade e transform, 400 ms no <html>
  function anRota(para, de){
    if (!anAtivo || anReduz()) return;
    if (!LAN.entraConversa(para && para.path, de && de.path)) return;
    var h = document.documentElement; h.removeAttribute('data-an-entra'); void h.offsetWidth; h.setAttribute('data-an-entra', '');
    clearTimeout(anEntraT); anEntraT = setTimeout(function(){ h.removeAttribute('data-an-entra'); }, 400);
  }
  // 3) o número que muda ROLA. Chave por elemento (lista, abas) ou, nos filtros, pelo botão (o texto do botão é refeito, o <i> é novo a cada vez)
  function anNumeros(){
    if (anReduz() || !anNumEl) return;
    var ns = document.querySelectorAll('.conversations-list-wrap span, [data-fe-barra] i'), i, el, t, chave, velho;
    for (i = 0; i < ns.length; i++) {
      el = ns[i]; if (el.children && el.children.length) continue;
      t = String(el.textContent || '').replace(/^\s+|\s+$/g, ''); if (!LAN.ehNumero(t)) continue;
      var bt = el.closest && el.closest('[data-fe-barra] button[data-id]');
      chave = bt ? bt.getAttribute('data-id') : null;
      velho = chave ? anNumChave[chave] : anNumEl.get(el);
      if (chave) anNumChave[chave] = t; else anNumEl.set(el, t);
      if (velho !== undefined && velho !== t && el.animate) { var s = LAN.sentidoDoNumero(velho, t); if (s) el.animate(LAN.quadrosDoNumero(s), { duration: 260, easing: 'cubic-bezier(.2,.9,.25,1)' }); }
    }
  }
  // 4) onda no toque (dentro do botão tocado)
  var AN_ALVOS = '[data-ap-acoes] button, [data-fe-barra] button, [data-dd-wa-etapa] .menu button, [data-dd-via] button';
  function anToque(ev){
    if (anReduz() || !ev || ev.button !== 0) return;
    var b = ev.target && ev.target.closest && ev.target.closest(AN_ALVOS); if (!b) return;
    var o = LAN.ondaDe(b.getBoundingClientRect(), ev.clientX, ev.clientY), s = document.createElement('span');
    s.className = 'dd-an-onda'; s.setAttribute('aria-hidden', 'true');
    s.style.width = o.tamanho + 'px'; s.style.height = o.tamanho + 'px'; s.style.left = o.left + 'px'; s.style.top = o.top + 'px';
    b.appendChild(s); setTimeout(function(){ if (s.parentNode) s.parentNode.removeChild(s); }, 520);
  }
  // 5) o botão «Etapa» pulsa depois que a etapa MUDA (o valor do botão trocou na mesma conversa), e avisa o ponto de encaixe (sem biblioteca)
  function anPulso(){
    var ab = document.querySelector('[data-dd-wa-etapa] > button.abre'), vv = ab && ab.querySelector('.v'), c = conversa(), id = c ? c.id : null;
    if (!ab || !vv) return;
    // enquanto salva o botão lê «gravando…» (e fica travado): isso não é etapa. Só vale o valor gravado de fato; se a gravação falhar o valor volta ao de antes e NÃO pulsa
    var v = LAN.etapaGravada(vv.textContent, !!ab.disabled); if (v === null) return;
    if (LAN.mudouEtapa(anEtapa.v, v, id !== null && id === anEtapa.conv) && !anReduz()) {
      ab.setAttribute('data-an-pulso', ''); clearTimeout(anPulsoT); anPulsoT = setTimeout(function(){ ab.removeAttribute('data-an-pulso'); }, 800);
      try { if (typeof window.__ddAnimaEncaixe === 'function') { var r = ab.getBoundingClientRect(); window.__ddAnimaEncaixe('etapa', { de: anEtapa.v, para: v, x: r.left + r.width / 2, y: r.top + r.height / 2 }); } } catch (e) {}
    }
    anEtapa.conv = id; anEtapa.v = v;
  }
  function limparAnima(){
    document.removeEventListener('scroll', anRolou, true); document.removeEventListener('pointerdown', anToque, true);
    clearTimeout(anRolaT); clearTimeout(anEntraT); clearTimeout(anPulsoT);
    var h = document.documentElement; h.removeAttribute('data-an-rolando'); h.removeAttribute('data-an-entra');
    var ps = document.querySelectorAll('.dd-an-onda'), i; for (i = 0; i < ps.length; i++) if (ps[i].parentNode) ps[i].parentNode.removeChild(ps[i]);
    var ab = document.querySelector('[data-dd-wa-etapa] > button.abre'); if (ab) ab.removeAttribute('data-an-pulso');
    anNumChave = {}; anEtapa = { conv: null, v: '' }; anNumEl = typeof WeakMap === 'function' ? new WeakMap() : null;
  }
  function atualizarAnima(){
    if (!visualWap()) { if (anAtivo) { anAtivo = false; limparAnima(); } return; }
    if (!anAtivo) { anAtivo = true; document.addEventListener('scroll', anRolou, true); document.addEventListener('pointerdown', anToque, true); }
    try { anNumeros(); } catch (e) {}
    try { anPulso(); } catch (e) {}
  }
`;

export const logicaAnimaJs = () => `var LAN = (function(){${LOGICA_ANIMA_JS}})();${GLUE_ANIMA_JS}`;
