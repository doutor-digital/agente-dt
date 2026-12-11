/**
 * Aparência «WhatsApp Web» — TEMA ESCURO (prévia aprovada pelo João em 08/12/2026: previa-lote4.js). Só vale com o visual «WhatsApp Web» ligado (para todos desde 11/12;
 * no tema escuro do próprio Chatwoot nada muda). A chave «Tema: Claro | Escuro» entra no item «Aparência» do menu do perfil, a escolha fica neste navegador (localStorage `dd-wap-tema`)
 * e as cores são as do WhatsApp escuro, no <html> (data-wap-escuro), nunca dependendo do body.
 *
 * O escuro cobre também a mídia/galeria e a pesquisa na conversa: essas regras ficam aqui, escopadas, e só passam a ter efeito quando essas telas entram.
 * Cuidados: CSS sem barra invertida e escopado em `html[data-dd-wap][data-dd-wa]`; só imagens `data:` embutidas.
 */
const P = 'html[data-dd-wap][data-dd-wa]';
const D = `${P}[data-wap-escuro]`;
const LIN = '.conversations-list .relative.flex.items-start';
const svg = (d: string, cor = '#54656f', w = 2) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='${cor}' stroke-width='${w}' stroke-linecap='round' stroke-linejoin='round'>${d}</svg>`)}")`;
const VOLTA = (cor: string) => svg("<path d='M19 12H5'/><path d='m12 19-7-7 7-7'/>", cor);
const PLAY_E = svg("<path d='M7 4.5v15l12-7.5z' fill='#e9edef' stroke='none'/>", '#e9edef');
const PAUSA_E = svg("<path d='M8 5v14M16 5v14'/>", '#e9edef', 3);

export const CSS_TEMA = `
/* a chave «Tema: Claro | Escuro» dentro do item «Aparência» do menu do perfil (as mesmas medidas do «Atual | WhatsApp Web»; em .tseg e não em .seg para a chave de aparência não mexer nesta) */
${P} [data-wap-tema] .tseg{margin-left:auto;display:inline-flex;background:rgba(127,127,127,.22);border-radius:14px;padding:2px}
${P} [data-wap-tema] .tseg button{border:0;background:transparent;color:inherit;font-size:12.5px;font-weight:500;padding:4px 10px;border-radius:12px;cursor:pointer}
${P} aside .n-dropdown-body [data-wap-tema] .tseg button[data-on]{background:#008069!important;color:#fff!important}
${D}{--wa-in:#202c33;--wa-out:#005c4b;--wa-txt:#e9edef;--wa-sub:#8696a0;--wa-cinza:#202c33;--wa-ic:#aebac1;--wa-linha:#222d34;--wa-borda:#2a3942;--wa-verde:#00a884;--wa-verde-esc:#00a884;color-scheme:dark}
${D} body,${D} #app,${D} .conversations-list-wrap,${D} .conversations-list,${D} .conversation-details-wrap,${D} section > div.max-w-sm.fixed,${D} section > div.max-w-sm.fixed .list-group,${D} [data-wap-nav]{background:#111b21!important;color:#e9edef!important}
${D} aside:has(~ main),${D} [data-wap-canais]{background:#202c33!important;border-color:#222d34!important}
${D} [data-wap-canais] *{color:#aebac1!important}
/* Contatos/Relatórios no trilho fechado (o desenho dos canais, chatwoot-aparencia-wa.ts): ícone e nome claros; o ativo, a pílula cinza-escura */
${D}:not([data-dd-wa-menu]) aside[data-wap-fechado] nav>ul>li:not([data-wap-canais])>a[data-dd-wa-nome]>div:first-child{color:#aebac1!important}
${D}:not([data-dd-wa-menu]) aside[data-wap-fechado] nav>ul>li:not([data-wap-canais])>a[data-dd-wa-nome]::after{color:#8696a0}
${D}:not([data-dd-wa-menu]) aside[data-wap-fechado] nav>ul>li:not([data-wap-canais])>a[data-dd-wa-nome]:hover>div:first-child{background:rgba(233,237,239,.08)}
${D}:not([data-dd-wa-menu]) aside[data-wap-fechado] nav>ul>li:not([data-wap-canais])>a[data-dd-wa-nome]:is(.font-medium,[aria-current],.router-link-active)>div:first-child{background:#2a3942!important;color:#e9edef!important}
${D}:not([data-dd-wa-menu]) aside[data-wap-fechado] nav>ul>li:not([data-wap-canais])>a[data-dd-wa-nome]:is(.font-medium,[aria-current],.router-link-active)::after{color:#e9edef}
${D} .conversations-list-wrap > div,${D} .conversations-list-wrap h1{background:#111b21!important;border-color:#222d34!important}
${D} .conversations-list-wrap h1{color:#e9edef!important}
${D} ${LIN}{background-color:transparent!important;border-color:#222d34!important}
${D} ${LIN} *{border-color:#222d34!important}
${D} ${LIN}:hover,${D} ${LIN}.active{background:#2a3942!important}
${D} .conversations-list h4{color:#e9edef!important}
${D} .conversations-list .leading-6,${D} .conversations-list .leading-6 *{color:#8696a0!important}
${D} [data-wap-busca],${D} .conversations-list-wrap input{background:#202c33!important;color:#e9edef!important}
${D} [data-wap-cab],${D} .conversation-details-wrap > div.border-b,${D} [data-wap-pesq]{background:#202c33!important;border-color:#222d34!important;color:#e9edef!important}
${D} [data-wap-cab] *{color:#e9edef}
${D} [data-wap-cab] .text-n-slate-11{color:#8696a0!important}
/* o topo da conversa («Sofia atendendo» + botão «Pausar»): no escuro o botão branco vira cinza-escuro de borda roxa e o texto clareia */
${D} [data-wap-sofia] .st{color:#c4b5fd!important}
${D} [data-wap-sofia] .ic{background:#202c33!important;border-color:#4b3a7a!important;color:#c4b5fd!important}
${D} [data-wap-sofia] .ic:hover{background:#2a2147!important}
${D} [data-wap-sofia]:is([data-m=calada],[data-m=pausada]) .st{color:#fbbf24!important}
${D} [data-wap-sofia]:is([data-m=calada],[data-m=pausada]) .ic{border-color:#2f6b47!important;color:#6fcf9f!important}
${D} :has(> ul.conversation-panel),${D} ul.conversation-panel{background-color:#0b141a!important;background-image:none!important}
${D} .left-bubble{background:#202c33!important;color:#e9edef!important}
${D} .right-bubble:not([class~="bg-n-solid-amber"]){background:#005c4b!important;color:#e9edef!important}
${D} .right-bubble[class~="bg-n-solid-amber"]{background:#3b3320!important;color:#e9d9a6!important}
${D} :is(.left-bubble,.right-bubble):not([class~="bg-n-solid-amber"]) .prose,${D} :is(.left-bubble,.right-bubble):not([class~="bg-n-solid-amber"]) .prose *:not(a){color:#e9edef!important}
${D} .right-bubble[class~="bg-n-solid-amber"] .prose,${D} .right-bubble[class~="bg-n-solid-amber"] .prose *:not(a){color:#e9d9a6!important}
${D} :is(.left-bubble,.right-bubble) .prose a{color:#8dd9f7!important}
${D} :is(.left-bubble,.right-bubble) > div.text-xs,${D} :is(.left-bubble,.right-bubble) > div.text-xs *{color:#8696a0!important}
${D} [data-wap-tr]{color:#e9edef!important}
${D} [data-bubble-name=audio] .skip-context-menu > div > button:first-child,${D} [data-bubble-name=audio] .skip-context-menu > div > button:first-child span{color:#d1d7db!important}
${D} [data-bubble-name=audio] input[type=range]::-webkit-slider-thumb{background:#d1d7db}
${D} [data-bubble-name=audio] .skip-context-menu > div > .tabular-nums::after{color:#8696a0}
${D} .reply-box,${D} .reply-box > div,${D} [data-dd-via]{background:#202c33!important;border-color:#222d34!important}
${D} .reply-box__top,${D} .reply-box__top .input,${D} .reply-box .ProseMirror{background:#2a3942!important;color:#e9edef!important}
${D} .reply-box .ProseMirror p.empty-node::before{color:#8696a0!important}
${D} .reply-editor{background:#1d282f!important;color:#8696a0!important}
${D} [data-wap-midia],${D} [data-wap-ct],${D} section > div.max-w-sm.fixed [channel-type],${D} section > div.max-w-sm.fixed .h-12.border-b,${D} section > div.max-w-sm.fixed .list-group [data-draggable] > div.text-sm,${D} section > div.max-w-sm.fixed .list-group [data-draggable] > div.text-sm > *{background:#111b21!important;border-color:#222d34!important;color:#e9edef!important}
${D} [data-wap-ct] label,${D} section > div.max-w-sm.fixed h3{color:#e9edef!important}
${D} [data-wap-midia] .t,${D} [data-wap-ct] small{color:#8696a0!important}
${D} [data-wap-ct] label i{filter:invert(.85)}
${D} [data-wap-midia] .g a{background-color:#202c33!important;color:#aebac1!important}
${D} [data-wap-galeria]{background:#111b21;color:#e9edef;box-shadow:-2px 0 12px rgba(0,0,0,.5)}
${D} [data-wap-galeria] .top,${D} [data-wap-galeria] .abas{border-color:#222d34}
${D} [data-wap-galeria] .li b{color:#e9edef}
${D} [data-wap-galeria] .li i{color:#aebac1}
${D} [data-wap-galeria] .li:hover{background:#202c33}
${D} [data-wap-galeria] .abas button{color:#8696a0}
${D} [data-wap-galeria] .abas button[data-on]{color:#00a884;border-bottom-color:#00a884}
${D} [data-wap-galeria] .top .vt{background-image:${VOLTA('#e9edef')}}
${D} [data-wap-galeria] .li .ic{background-color:#202c33}
${D} [data-wap-galeria] :is(.mes,.li small,.vazio){color:#8696a0}
${D} [data-wap-galeria] .parcial{background:#182229;color:#aebac1}
${D} [data-wap-galeria] .q{background-color:#202c33}
${D} [data-wap-pesq] button[data-a=fecha]{background-image:${VOLTA('#e9edef')}}
${D} [data-wap-pesq] button[data-a=sobe]{background-image:${svg("<path d='m18 15-6-6-6 6'/>", '#aebac1')}}
${D} [data-wap-pesq] button[data-a=desce]{background-image:${svg("<path d='m6 9 6 6 6-6'/>", '#aebac1')}}
${D} [data-wap-lupa]::before{background:#aebac1}
${D} .reply-box .left-wrap{background:#2a3942!important}
${D} ${LIN} span.bg-n-teal-9{background-color:#00a884!important}
${D} [data-wap-nav]{border-color:#222d34!important}
${D} [data-wap-nav] .t{color:#aebac1!important}
${D} [data-wap-nav] a[data-on] .t{background:#103529!important;color:#e9edef!important}
${D} [data-wap-nav] b{color:#aebac1!important}
${D} [data-wap-dataflut]{background:#182229!important;color:#8696a0!important}
${D} [data-wap-galeria] .tc{background:#103529 ${PLAY_E} 55% center/20px no-repeat}
${D} [data-wap-galeria] .tc[data-tocando]{background-color:#1d5a3c;background-image:${PAUSA_E};background-position:center}
/* cada fundo branco com !important da aparência clara tem aqui o seu escuro (um teste confere a lista): faixa «Pausar a Sofia», registros de atividade, selo do dia, abas da lista, botões ao lado da caixa de resposta e menu do perfil */
${D} [data-dd-pausar]{background:#202c33!important;border-color:#222d34!important;color:#aebac1!important}
${D} [data-bubble-name="activity"]{background:#182229!important;color:#aebac1!important;box-shadow:none!important}
${D} .message-bubble-container[data-dd-dia]::after{background:#182229!important;color:#aebac1!important;box-shadow:none!important}
${D} .conversations-list-wrap > div.border-b li a{background:#202c33!important;border-color:#2a3942!important;color:#aebac1!important}
${D} .conversations-list-wrap > div.border-b li a:hover{background:#2a3942!important}
${D} .conversations-list-wrap > div.border-b li a.text-n-blue-11{background:#103529!important;border-color:#103529!important;color:#d9fdd3!important}
${D} .reply-box:not(:has(.reply-box__top .cursor-not-allowed)) .left-wrap > *{background:#2a3942!important}
${D} aside .n-dropdown-body{background:#233138!important;border-color:#2a3942!important;color:#e9edef!important;box-shadow:0 2px 10px rgba(0,0,0,.5)!important}
${D} aside .n-dropdown-body,${D} aside .n-dropdown-body *:not(.seg button[data-on]):not(.tseg button[data-on]){color:#e9edef!important}
${D} aside .n-dropdown-body .seg,${D} aside .n-dropdown-body .tseg{background:#374248!important}
${D} aside .n-dropdown-body .seg button[data-on],${D} aside .n-dropdown-body .tseg button[data-on]{background:#008069!important;color:#fff!important}
${D} aside .n-dropdown-body li button:hover,${D} aside .n-dropdown-body .lin:hover{background:#2a3942!important}
${D} section > div.max-w-sm.fixed [data-wap-ct],${D} section > div.max-w-sm.fixed .list-group [data-draggable] > div.text-sm > button,${D} section > div.max-w-sm.fixed .list-group [data-draggable] > div.text-sm > div{background:#111b21!important}
${D} [data-wap-busca]:hover{background:#2a3942}
${D} .conversations-list-wrap a[data-dd-filtro-todas]{background:#103529!important;color:#d9fdd3!important}
${D} [data-dd-wa-consulta],${D} [data-wap-cab] > div:first-child > div.flex-col > div:nth-child(2) > [data-wap-sofia] ~ span:not([data-wap-sofia]){color:#8696a0!important}
${D} [data-wap-dur],${D} .tabular-nums.text-xs{color:#d1d7db!important}
${D} [data-wap-midia] .t b{color:#00a884!important}
${D} .text-n-slate-9{color:#8696a0!important}
${D} .conversations-list .relative.flex.items-start:not(:hover){background:transparent!important}
${D} .conversations-list .relative.flex.items-start:hover{background:#2a3942!important}
${D} .conversations-list .active .relative.flex.items-start,${D} ${LIN}.active{background:#2a3942!important}
${D} [data-wap-pesq] .pill{background:#2a3942}
${D} [data-wap-pesq] input{color:#e9edef!important}
`.trim();

/** Funções puras do tema (testadas com `new Function`; no navegador entram no MESMO bloco do modo, como `LT`). */
export const LOGICA_TEMA_JS = String.raw`
  // só o texto «escuro» liga o escuro; qualquer outra coisa (vazio, lixo, «claro») é claro
  function ehEscuro(v){ return String(v == null ? '' : v) === 'escuro'; }
  function proximoValor(escuro){ return escuro ? 'escuro' : 'claro'; }
  return { ehEscuro: ehEscuro, proximoValor: proximoValor };
`;

/**
 * A cola com o DOM. Entra no MESMO bloco do modo (`__TEMA__`), por isso usa `visualWap()`. Regras que cumpre (e o teste confere): só roda com html[data-dd-wap];
 * sem ele desfaz o que pôs (o atributo, a classe `dark` que ela mesma pôs e a chave do menu); o único dado guardado é a escolha do tema; nenhuma escrita no Chatwoot,
 * nenhum observador, nenhum timer, nenhum ouvinte novo no documento, nada de innerHTML.
 */
export const GLUE_TEMA_JS = String.raw`
  // ── TEMA ESCURO da aparência «WhatsApp Web»: a chave fica no menu do perfil, junto da chave de aparência ──
  var tmAtivo = false, tm = { escuroPorNos: false };
  function tmNo(tag, cls, texto){ var e = document.createElement(tag); if (cls) e.className = cls; if (texto != null) e.textContent = texto; return e; }
  function tmFlag(e, a, on){ if (e.hasAttribute(a) !== !!on) { if (on) e.setAttribute(a, ''); else e.removeAttribute(a); } }
  function tmTodos(sel, f){ var ns = document.querySelectorAll(sel); for (var i = 0; i < ns.length; i++) f(ns[i]); }
  function tmEscolhido(){ try { return LT.ehEscuro(localStorage.getItem('dd-wap-tema')); } catch (e) { return false; } }
  function tmEscuro(on){
    var h = document.documentElement; tmFlag(h, 'data-wap-escuro', on);
    if (on) { if (h.classList && !h.classList.contains('dark')) { h.classList.add('dark'); tm.escuroPorNos = true; } }
    else if (tm.escuroPorNos) { h.classList.remove('dark'); tm.escuroPorNos = false; }
    tmTodos('[data-wap-tema] .tseg button', function(b){ var s = (b.getAttribute('data-t') === 'escuro') === on; tmFlag(b, 'data-on', s); b.setAttribute('aria-pressed', s ? 'true' : 'false'); });
  }
  function tmAplicar(){
    var on = tmEscolhido(), h = document.documentElement;
    if (h.hasAttribute('data-wap-escuro') !== on || (on && h.classList && !h.classList.contains('dark'))) tmEscuro(on);
  }
  function tmNoMenu(){
    var li = document.querySelector('li[data-wap-menu]'); if (!li || li.querySelector('[data-wap-tema]')) return;
    var d = tmNo('div', 'lin'), seg = tmNo('span', 'tseg'), on = document.documentElement.hasAttribute('data-wap-escuro');
    d.setAttribute('data-wap-tema', ''); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Tema');
    d.appendChild(tmNo('span', 'i-lucide-moon size-4 text-n-slate-11')); d.appendChild(tmNo('span', '', 'Tema'));
    [['claro', 'Claro'], ['escuro', 'Escuro']].forEach(function(x){
      var b = tmNo('button', '', x[1]); b.type = 'button'; b.setAttribute('data-t', x[0]); tmFlag(b, 'data-on', (x[0] === 'escuro') === on); b.setAttribute('aria-pressed', (x[0] === 'escuro') === on ? 'true' : 'false');
      b.addEventListener('click', function(ev){ if (ev && ev.stopPropagation) ev.stopPropagation(); try { localStorage.setItem('dd-wap-tema', LT.proximoValor(x[0] === 'escuro')); } catch (e) {} tmEscuro(x[0] === 'escuro'); });
      seg.appendChild(b);
    });
    d.appendChild(seg); li.appendChild(d);
  }

  // ── o laço (1 s): liga, mantém e desfaz ──
  function limparTema(){
    tmTodos('[data-wap-tema]', function(e){ if (e.parentNode) e.parentNode.removeChild(e); });
    tmEscuro(false);
  }
  function atualizarTema(){
    if (!visualWap()) { if (tmAtivo) { tmAtivo = false; limparTema(); } return; }
    tmAtivo = true;
    try { tmAplicar(); } catch (e) {}
    try { tmNoMenu(); } catch (e) {}
  }
`;

/** O que entra no `menu.js` no lugar de `__TEMA__`: as funções puras (`LT`) e a cola com o DOM. */
export const logicaTemaJs = () => `var LT = (function(){${LOGICA_TEMA_JS}})();\n${GLUE_TEMA_JS}`;
