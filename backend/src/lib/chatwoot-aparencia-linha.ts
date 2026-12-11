/**
 * Aparência «WhatsApp Web» — FILEIRA DE FILTROS EM UMA LINHA (versão 1 «Uma linha», aprovada pelo João em 11/12/2026).
 *
 * Na fileira de filtros do PR 1 (`[data-fe-barra]`): o botão «Todos 26 ▾» entra como PRIMEIRO item da fileira e abre as abas nativas (Minhas, Não atribuídas, Todos); as abas nativas
 * ficam escondidas (só quando o botão existe). A fileira não quebra mais em várias linhas: tem UMA linha com barra de rolagem fina embaixo, a roda do mouse rola para o lado e NÃO há setas.
 *
 * NÃO LÊ NEM ESCREVE FILTRO DA LOJA: escolher uma aba é clicar a aba nativa do Chatwoot (ele troca a lista); este módulo não chama nenhuma ação da loja e não faz nenhuma chamada de rede.
 * Cuidados: nenhum elemento duplica ao reaplicar (o «Todos» é único; a sobra é removida); o ouvinte de teclado e de mouse do documento só existe com o menu aberto; CSS escopado em
 * `html[data-dd-wap][data-dd-wa]`, sem barra invertida, imagens só `data:`.
 */
const P = 'html[data-dd-wap][data-dd-wa]';
const ico = (corpo: string, cor: string, larg = 2) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='${cor}' stroke-width='${larg}' stroke-linecap='round' stroke-linejoin='round'>${corpo}</svg>`)}")`;
const SETA = "<path d='m6 9 6 6 6-6'/>";
const F = `${P} #app [data-fe-barra]`;
const POP = `${P} #dd-ln-pop`;

export const CSS_LINHA = `
@keyframes ddLnEntra{from{opacity:0;transform:translateY(3px)}to{opacity:1;transform:none}}
${F}{flex-wrap:nowrap!important;overflow-x:auto!important;overflow-y:hidden!important;scrollbar-width:auto!important;scrollbar-color:auto!important;padding-right:12px!important;padding-bottom:4px!important;scroll-behavior:smooth}
${F}::-webkit-scrollbar{display:block!important;height:6px!important}
${F}::-webkit-scrollbar-track{background:transparent!important}
${F}::-webkit-scrollbar-thumb{background:#c4cbd0!important;border-radius:3px!important}
${F}::-webkit-scrollbar-thumb:hover{background:#8696a0!important}
${F} > *{flex:0 0 auto!important}
${F} > button.dd-ln-at{padding-right:26px!important;background-image:${ico(SETA, '#54656f', 2.2)}!important;background-position:right 9px center!important;background-size:12px!important;background-repeat:no-repeat!important;font-weight:600!important}
${P} .conversations-list-wrap:has([data-fe-barra] > .dd-ln-at) > div.h-10{display:none!important}
${POP}{position:fixed;z-index:9003;box-sizing:border-box;width:252px;max-width:calc(100vw - 16px);padding:6px 0;border:1px solid #e9edef;border-radius:12px;background:#fff;box-shadow:0 2px 6px rgba(11,20,26,.06),0 12px 32px rgba(11,20,26,.16);font-family:var(--dd-wa-fonte);font-size:13.5px;color:#111b21;animation:ddLnEntra .14s ease-out}
${POP} .t{padding:8px 16px 6px;font-size:12px;color:#667781}
${POP} button.o{display:flex;align-items:center;gap:10px;width:100%;min-height:40px;padding:0 16px;border:0;background:none;font:inherit;color:inherit;text-align:left;cursor:pointer}
${POP} button.o:hover{background:#f5f6f6}
${POP} button.o::before{content:"";flex:0 0 16px;height:16px;box-sizing:border-box;border-radius:50%;border:1.5px solid #c4ccd1}
${POP} button.o[aria-checked="true"]::before{border:5px solid #00a884}
${POP} button.o small{margin-left:auto;font-size:12px;color:#667781}
${POP} button:focus-visible{outline:none;box-shadow:0 0 0 3px rgba(0,168,132,.22)}
@media (prefers-reduced-motion: reduce){
${POP}{animation:none}
${F}{scroll-behavior:auto}
}
`.trim();

/**
 * A cola com o DOM (não há funções puras). Entra no MESMO bloco do modo. A única «escrita» é o clique na aba nativa que a pessoa escolheu.
 */
export const GLUE_LINHA_JS = String.raw`
  var lnAt = null, lnPop = null, lnPopOuv = false, lnFlVisto = null;
  function lnNo(tag, cls, txt){ var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function lnTira(e){ if (e && e.parentNode) e.parentNode.removeChild(e); }
  function lnAbas(){ return document.querySelectorAll('.conversations-list-wrap > div.h-10 li > a'); }
  function lnAbaAtiva(){ var as = lnAbas(); for (var i = 0; i < as.length; i++) if (/after:opacity-100/.test(String(as[i].className))) return as[i]; return null; }
  function lnFecharPop(){
    lnTira(lnPop); lnPop = null;
    if (lnPopOuv) { document.removeEventListener('mousedown', lnFora, true); document.removeEventListener('keydown', lnTecla, true); lnPopOuv = false; }
  }
  function lnFora(e){ if (lnPop && !lnPop.contains(e.target) && !(e.target.closest && e.target.closest('.dd-ln-at'))) lnFecharPop(); }
  function lnTecla(e){ if (lnPop && e.key === 'Escape') lnFecharPop(); }
  function lnPosicionar(b){
    var r = b.getBoundingClientRect(), h = lnPop.offsetHeight || 0, w = lnPop.offsetWidth || 252, vh = window.innerHeight || 768, vw = window.innerWidth || 1024;
    lnPop.style.top = Math.round(r.bottom + 8 + h > vh - 8 ? Math.max(8, r.top - 8 - h) : r.bottom + 8) + 'px';
    lnPop.style.left = Math.round(Math.max(8, Math.min(r.left, vw - w - 8))) + 'px';
  }
  function lnAbrirAbas(b){
    if (lnPop) { lnFecharPop(); return; }
    if (etapaAberta()) fecharEtapa(false); // o menu «Etapa» e este não ficam abertos juntos: abrir um fecha o outro
    lnPop = lnNo('div'); lnPop.id = 'dd-ln-pop'; lnPop.setAttribute('role', 'dialog'); lnPop.setAttribute('aria-label', 'Mostrar conversas');
    document.addEventListener('mousedown', lnFora, true); document.addEventListener('keydown', lnTecla, true); lnPopOuv = true;
    lnPop.appendChild(lnNo('div', 't', 'Mostrar conversas'));
    var as = lnAbas();
    for (var i = 0; i < as.length; i++) (function(a){
      var o = lnNo('button', 'o', String(a.firstChild && a.firstChild.textContent || '').trim()); o.type = 'button'; o.setAttribute('role', 'menuitemradio'); o.setAttribute('aria-checked', String(/after:opacity-100/.test(String(a.className))));
      var n = a.querySelector('span'); if (n && n.textContent) o.appendChild(lnNo('small', '', n.textContent));
      o.addEventListener('click', function(){ a.click(); lnFecharPop(); setTimeout(lnPintar, 80); });
      lnPop.appendChild(o);
    })(as[i]);
    document.body.appendChild(lnPop); lnPosicionar(b);
    var f1 = lnPop.querySelector('[aria-checked="true"]') || lnPop.querySelector('button'); if (f1 && f1.focus) f1.focus();
  }
  function lnPintar(){
    if (lnAt) { var a = lnAbaAtiva(), t = a ? String(a.textContent || '').replace(/\s+/g, ' ').trim() : 'Todos'; if (lnAt.textContent !== t) lnAt.textContent = t; }
  }
  function lnRolagem(e){
    var fl = lnFlVisto; if (!fl) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && fl.scrollWidth > fl.clientWidth) { e.preventDefault(); fl.scrollLeft += e.deltaY; }
  }
  function lnAtualizar(){
    var fl = document.querySelector('[data-fe-barra]'), i;
    if (lnPop && etapaAberta()) lnFecharPop(); // abriram o menu «Etapa» com este aberto: este fecha
    // «Todos N ▾»: o primeiro item da fileira; só existe com as abas nativas na tela
    var ats = document.querySelectorAll('.dd-ln-at');
    for (i = 0; i < ats.length; i++) if (ats[i] !== lnAt || !fl) lnTira(ats[i]);
    if (fl && lnAbas().length) {
      if (!lnAt) { lnAt = lnNo('button', 'dd-ln-at'); lnAt.type = 'button'; lnAt.title = 'Minhas, não atribuídas ou todas'; lnAt.setAttribute('aria-haspopup', 'dialog'); lnAt.addEventListener('click', function(e){ e.stopPropagation(); lnAbrirAbas(lnAt); }); }
      if (fl.firstElementChild !== lnAt) fl.insertBefore(lnAt, fl.firstChild);
    } else if (lnAt) { lnTira(lnAt); lnAt = null; }
    if (fl && lnFlVisto !== fl) { if (lnFlVisto) lnFlVisto.removeEventListener('wheel', lnRolagem); lnFlVisto = fl; fl.addEventListener('wheel', lnRolagem, { passive: false }); }
    lnPintar();
  }
  function lnLimpar(){
    lnFecharPop();
    if (lnFlVisto) lnFlVisto.removeEventListener('wheel', lnRolagem); lnFlVisto = null;
    lnTira(lnAt); var l = document.querySelectorAll('.dd-ln-at'); for (var i = 0; i < l.length; i++) lnTira(l[i]);
    lnAt = null;
  }
`;

/** O que entra no `menu.js` no lugar de `__PACOTE2__` (a parte da fileira em uma linha). */
export const logicaLinhaJs = () => GLUE_LINHA_JS;
