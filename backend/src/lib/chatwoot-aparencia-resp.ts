/**
 * Aparência «WhatsApp Web» — RESPONSIVO por largura do PAINEL da conversa (não da janela). Só vale com a escolha «WhatsApp Web» do menu do perfil; em «Atual» nada muda.
 *
 * O MEDIDOR (um ResizeObserver em `.conversation-details-wrap`, religado quando o painel é trocado) marca no <html>:
 *  - `data-dd-painel` = «estreito» (< 560 px) | «medio» (< 900 px) | «largo». É o gancho de largura para as outras peças (o PR seguinte também usa);
 *  - `data-dd-cab-apertado` quando o bloco «Sofia atendendo / Pausar» encosta num botão do cabeçalho que está fora da coluna do nome, ou quando o botão de pausa passa da coluna.
 *    A marca só sai quando o painel cresce 60 px além da largura em que ela entrou (histerese: sem pisca-pisca) e quando a pessoa troca de conversa.
 *
 * O CSS usa as duas marcas: o bloco da Sofia ENCOLHE (antes tinha `flex:none` e passava por cima dos botões ou era cortado); com o cabeçalho apertado o texto some e ficam o robô e o botão de pausa;
 * com o painel estreito o botão fica só com o ícone. Nenhum ouvinte novo no documento e nenhum MutationObserver: a passada do modo religa o observador e confere a conversa.
 * Só LÊ a tela (medidas) e escreve duas marcas no <html>; nada é gravado no Chatwoot.
 */
const P = 'html[data-dd-wap][data-dd-wa]';
const SOFIA = `${P} [data-wap-cab] [data-wap-sofia]`;

export const CSS_RESP = `
${SOFIA}{flex-shrink:1!important;min-width:0!important}
${SOFIA} .st{flex:0 1 auto!important;min-width:0!important;overflow:hidden!important;text-overflow:ellipsis!important;white-space:nowrap!important}
${SOFIA} .ic{flex:0 0 auto!important}
${P}[data-dd-cab-apertado] [data-wap-cab] [data-wap-sofia] .st{display:none!important}
${P}[data-dd-painel="estreito"] [data-wap-cab] [data-wap-sofia] .ic::after{content:none!important}
${P}[data-dd-painel="estreito"] [data-wap-cab] [data-wap-sofia] .ic{padding:0 6px!important;min-width:0!important}
`.trim();

/**
 * Funções puras (testadas com `new Function`):
 *  - faixaDoPainel(largura): «estreito» | «medio» | «largo»; sem largura (painel fora da tela) devolve «»;
 *  - encosta(a, b): os dois retângulos {left,right,top,bottom} se sobrepõem (folga de 1 px);
 *  - passaDe(botao, coluna): o botão passa da borda direita da coluna (folga de meio pixel);
 *  - soltaApertado(larguraAgora, larguraQueEntrou): o painel cresceu mais de 60 px desde que a marca entrou.
 */
export const LOGICA_RESP_JS = String.raw`
  function faixaDoPainel(w){ return !(w > 0) ? '' : w < 560 ? 'estreito' : w < 900 ? 'medio' : 'largo'; }
  function encosta(a, b){ return a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1; }
  function passaDe(botao, coluna){ return botao.right > coluna.right + 0.5; }
  function soltaApertado(agora, entrou){ return agora > entrou + 60; }
  return { faixaDoPainel: faixaDoPainel, encosta: encosta, passaDe: passaDe, soltaApertado: soltaApertado };
`;

/** A cola com o DOM. Entra no MESMO bloco do modo (`__RESP__`), por isso usa `visualWap()`. */
export const GLUE_RESP_JS = String.raw`
  var rsAtivo = false, rsAlvo = null, rsRO = null, rsW0 = 0, rsCaminho = null;
  function rsLargura(){ return rsAlvo && rsAlvo.isConnected ? rsAlvo.getBoundingClientRect().width : 0; }
  function rsMarca(nome, valor){
    var h = document.documentElement;
    if (valor) { if (h.getAttribute(nome) !== valor) h.setAttribute(nome, valor); } else if (h.hasAttribute(nome)) h.removeAttribute(nome);
  }
  // o bloco da Sofia encosta num botão do cabeçalho (fora da coluna do nome) ou o botão de pausa passa da coluna? com a marca ligada só solta quando o painel cresce 60 px
  function rsApertar(){
    var sof = document.querySelector('[data-wap-cab] [data-wap-sofia]'), cab = sof && sof.closest ? sof.closest('[data-wap-cab]') : null;
    if (!sof || !cab) { rsMarca('data-dd-cab-apertado', ''); return; }
    var pw = rsLargura();
    if (document.documentElement.hasAttribute('data-dd-cab-apertado')) {
      if (!LRS.soltaApertado(pw, rsW0)) return;
      rsMarca('data-dd-cab-apertado', ''); // solta e mede de novo na mesma volta (o texto voltou à tela)
    }
    var r = sof.getBoundingClientRect(), col = (sof.closest && sof.closest('.min-w-0')) || sof.parentElement, bs = cab.querySelectorAll('button, a'), bate = false, i, q;
    for (i = 0; i < bs.length && !bate; i++) {
      if ((col && col.contains(bs[i])) || bs[i].contains(sof)) continue;
      q = bs[i].getBoundingClientRect(); if (q.width && LRS.encosta(r, q)) bate = true;
    }
    var ic = sof.querySelector('.ic'), cortado = !!(ic && col && LRS.passaDe(ic.getBoundingClientRect(), col.getBoundingClientRect()));
    if (bate || cortado) { rsMarca('data-dd-cab-apertado', '1'); rsW0 = pw; }
  }
  function rsMedir(){ rsMarca('data-dd-painel', LRS.faixaDoPainel(rsLargura())); rsApertar(); }
  function rsSoltarObservador(){ if (rsRO) { try { rsRO.disconnect(); } catch (e) {} rsRO = null; } }
  function limparResp(){
    rsSoltarObservador(); rsAlvo = null; rsW0 = 0; rsCaminho = null;
    rsMarca('data-dd-painel', ''); rsMarca('data-dd-cab-apertado', '');
  }
  function atualizarResp(){
    if (!visualWap()) { if (rsAtivo) { rsAtivo = false; limparResp(); } return; }
    rsAtivo = true;
    var w = document.querySelector('.conversation-details-wrap');
    if (w !== rsAlvo) {
      rsSoltarObservador(); rsAlvo = w;
      if (w && typeof ResizeObserver === 'function') { rsRO = new ResizeObserver(function(){ try { rsMedir(); } catch (e) {} }); rsRO.observe(w); }
      try { rsMedir(); } catch (e) {}
    }
    var c = String(location.pathname);
    if (c !== rsCaminho) { rsCaminho = c; rsMarca('data-dd-cab-apertado', ''); } // outra conversa: o cabeçalho é outro, mede de novo
    try { rsApertar(); } catch (e) {}
  }
`;

/** O que entra no `menu.js` no lugar de `__RESP__`: as funções puras (`LRS`) e a cola com o DOM. */
export const logicaRespJs = () => `var LRS = (function(){${LOGICA_RESP_JS}})();${GLUE_RESP_JS}`;
