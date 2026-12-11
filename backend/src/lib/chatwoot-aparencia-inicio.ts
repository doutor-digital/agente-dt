/**
 * Aparência «WhatsApp Web» — INÍCIO DA CONVERSA, versão 3 «Linha» (aprovada pelo João em 11/12/2026: provador.js, escolha in=3), e o espaço dos AVISOS DO SISTEMA.
 *
 * O início: na primeira posição da lista de mensagens, SÓ quando o começo do histórico já foi carregado (`allMessagesLoaded`), uma linha fina de ponta a ponta com o texto no meio:
 * «Início da conversa · 12 de março de 2026, 14:03 · Anúncio «título»» e, embaixo, «Só a equipe vê» com um cadeado pequeno. A origem vem da nota «Veio do anúncio «…»», do cartão de anúncio na tela,
 * da campanha ou da origem do contato (nessa ordem). Sem origem conhecida a linha traz só a data.
 * Os avisos do sistema («Atribuído a…», «Etapa mudou…») ganham 14 px de espaço acima e abaixo e não colam mais no balão (11/12, «TÁ MT COLADO»).
 *
 * Só LÊ a tela e a loja: nada é gravado. Um item só: o nó `li#dd-in` é refeito só quando muda a conversa, a data ou a origem, ou quando o Vue o tira do lugar; sobra de reaplicação é removida.
 * Cuidados: texto de conversa só entra por `textContent`; CSS escopado em `html[data-dd-wap][data-dd-wa]`, sem barra invertida, imagens só `data:`.
 */
const P = 'html[data-dd-wap][data-dd-wa]';
const CADEADO = `url("data:image/svg+xml,${encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='#8696a0' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'><rect width='18' height='11' x='3' y='11' rx='2'/><path d='M7 11V7a5 5 0 0 1 10 0v4'/></svg>")}")`;

export const CSS_INICIO = `
${P} ul.conversation-panel > li#dd-in{list-style:none!important;display:flex!important;justify-content:center!important;flex:0 0 auto!important;width:100%!important;box-sizing:border-box!important;margin:14px 0 4px!important;padding:0 8%!important;min-height:0!important}
${P} ul.conversation-panel > li#dd-in ~ li{margin-top:0!important}
${P} ul.conversation-panel:has(> li#dd-in){justify-content:flex-start!important}
${P} #dd-in .cx{display:flex;align-items:center;gap:12px;box-sizing:border-box;width:100%;font-family:var(--dd-wa-fonte);font-size:12.5px;line-height:18px;color:#667781;text-align:center}
${P} #dd-in .cx::before,${P} #dd-in .cx::after{content:"";flex:1 1 0;height:1px;background:#d1d7db}
${P} #dd-in .tx3{flex:0 1 auto;max-width:70%;overflow-wrap:anywhere}
${P} #dd-in .pv{display:block;margin-top:1px;color:#8696a0;font-size:11.5px}
${P} #dd-in .pv::before{content:"";display:inline-block;width:11px;height:11px;margin-right:4px;vertical-align:-1px;background:${CADEADO} center/contain no-repeat}
${P} ul.conversation-panel .message-bubble-container.justify-center:not([data-dd-dia]){margin-top:14px!important;margin-bottom:14px!important}
`.trim();

/**
 * Funções puras do início (testadas com `new Function`; no navegador entram no MESMO bloco do modo, como `LIN`). Nada aqui toca o DOM.
 *  - dataLonga(seg, agora): «12 de março de 2026, 14:03» (o ano só aparece quando não é o ano de agora);
 *  - origemDe(chat, textoDoCartao): «Anúncio «título»», «Campanha «nome»», a origem do contato, ou '';
 *  - linhaDe(seg, agora, origem): o texto da linha;
 *  - assinatura(chat, origem): muda quando é preciso refazer a linha.
 */
export const LOGICA_INICIO_JS = String.raw`
  var MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  function pad2(n){ return (n < 10 ? '0' : '') + n; }
  function dataLonga(seg, agora){
    var d = new Date(seg * 1000), h = new Date(agora), ano = d.getFullYear() !== h.getFullYear() ? ' de ' + d.getFullYear() : '';
    return d.getDate() + ' de ' + MESES[d.getMonth()] + ano + ', ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function origemDe(c, cartao){
    var pc = (c && c.meta && c.meta.sender && c.meta.sender.custom_attributes) || {}, ms = (c && c.messages) || [], i;
    for (i = 0; i < ms.length; i++) { var k = /Veio do anúncio\s*«([^»]+)»/.exec(String(ms[i] && ms[i].content || '')); if (k) return 'Anúncio «' + k[1].trim() + '»'; }
    var lin = String(cartao || '').split('\n');
    for (i = 0; i < lin.length; i++) { var t = lin[i].trim(); if (t && !/^an[uú]ncio$/i.test(t)) return 'Anúncio «' + t + '»'; }
    if (pc.campanha_nome) return 'Campanha «' + pc.campanha_nome + '»';
    if (pc.origem) return String(pc.origem);
    return '';
  }
  function linhaDe(seg, agora, origem){ return 'Início da conversa · ' + dataLonga(seg, agora) + (origem ? ' · ' + origem : ''); }
  function assinatura(c, origem){ return [c.id, c.created_at, origem].join('|'); }
  return { dataLonga: dataLonga, origemDe: origemDe, linhaDe: linhaDe, assinatura: assinatura };
`;

/**
 * A cola com o DOM. Entra no MESMO bloco do modo, por isso usa `conversa()`. Só lê.
 */
export const GLUE_INICIO_JS = String.raw`
  var inAssin = '';
  function inNo(tag, cls, txt){ var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function inTirar(){ var l = document.querySelectorAll('#dd-in'); for (var i = 0; i < l.length; i++) if (l[i].parentNode) l[i].parentNode.removeChild(l[i]); inAssin = ''; }
  function inAtualizar(){
    var ul = document.querySelector('ul.conversation-panel'), c = conversa();
    if (!ul || !c || !c.id || !c.allMessagesLoaded || !c.created_at) { inTirar(); return; }
    var ref = document.querySelector('ul.conversation-panel [data-testid="whatsapp-referral"]');
    var origem = LIN.origemDe(c, ref ? (ref.innerText || ref.textContent || '') : ''), ass = LIN.assinatura(c, origem);
    var todos = document.querySelectorAll('#dd-in'), li = todos[0] || null, i;
    for (i = 1; i < todos.length; i++) if (todos[i].parentNode) todos[i].parentNode.removeChild(todos[i]); // sobra de reaplicação: nunca duas linhas
    if (li && li.parentNode === ul && ul.firstElementChild === li && ass === inAssin) return;
    if (li && li.parentNode) li.parentNode.removeChild(li);
    li = inNo('li'); li.id = 'dd-in'; inAssin = ass;
    var cx = inNo('div', 'cx'), t = inNo('div', 'tx3');
    t.appendChild(inNo('span', '', LIN.linhaDe(c.created_at, Date.now(), origem))); t.appendChild(inNo('span', 'pv', 'Só a equipe vê'));
    cx.appendChild(t); li.appendChild(cx); ul.insertBefore(li, ul.firstChild);
  }
  function inLimpar(){ inTirar(); }
`;

/** O que entra no `menu.js` no lugar de `__PACOTE2__`: as funções puras (`LIN`) e a cola com o DOM. */
export const logicaInicioJs = () => `var LIN = (function(){${LOGICA_INICIO_JS}})();${GLUE_INICIO_JS}`;
