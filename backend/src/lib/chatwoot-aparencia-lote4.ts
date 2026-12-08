/**
 * Aparência «WhatsApp Web» — LOTE 4 (prévias aprovadas pelo João em 08/12/2026: previa-lote3.js, previa-galeria5.js versão 1 e previa-lote4.js).
 * O que entra aqui (e só aparece com a escolha «WhatsApp Web» do menu do perfil; em «Atual» nada muda):
 *  - lista: chips Tudo · Não lidas · Esperando · Sofia no lugar de Minhas/Não atribuídas/Todos; «Resolvidas» vira «Arquivadas» no texto;
 *  - conversa: separador «N mensagens não lidas» e o número de não lidas no título da aba;
 *  - mídia: cartão «Mídia, links e docs» na tela do contato, visor em tela cheia e a GALERIA (versão 1: gaveta de 440 px à direita,
 *    tela cheia no celular; abas Mídia · Áudios · Docs · Links; grade de 3 por mês; áudio tocável com remetente e a própria transcrição);
 *  - pesquisa na conversa (pílula de 48 px, setas, destaque pela CSS Custom Highlight API);
 *  - lote 4: menus de clique direito enxutos, setinha ⌄ ao passar o mouse, arrastar o balão para responder (celular),
 *    faixa «Respondendo a» como citação, respostas rápidas «/» e o tema escuro.
 *
 * Cuidados: CSS sem barra invertida e só imagens `data:` embutidas; tudo escopado em `html[data-dd-wap][data-dd-wa]`.
 * O que NÃO veio das prévias: a seção «Na clínica» (dado fixo de 2 conversas) e o seletor de versões da galeria.
 * As funções puras ficam aqui (testadas com `new Function`); a cola com o DOM está em chatwoot-aparencia-lote4-dom.ts.
 */
import { GLUE_LOTE4_JS } from './chatwoot-aparencia-lote4-dom.js';

const P = 'html[data-dd-wap][data-dd-wa]';
const D = `${P}[data-wap-escuro]`;
const F = '"Segoe UI","Helvetica Neue",Helvetica,Arial,sans-serif';
const LIN = '.conversations-list .relative.flex.items-start';
const svg = (d: string, cor = '#54656f', w = 2) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='${cor}' stroke-width='${w}' stroke-linecap='round' stroke-linejoin='round'>${d}</svg>`)}")`;
const VOLTA = (cor: string) => svg("<path d='M19 12H5'/><path d='m12 19-7-7 7-7'/>", cor);
const LUPA = "<circle cx='11' cy='11' r='7'/><path d='m20 20-3.5-3.5'/>";
const SETA = svg("<path d='m6 9 6 6 6-6'/>", 'black', 2.4);
const RESP = svg("<path d='M9 14 4 9l5-5'/><path d='M4 9h10.5a5.5 5.5 0 0 1 0 11H11'/>", '#54656f');
const PLAY = svg("<path d='M7 4.5v15l12-7.5z' fill='#54656f' stroke='none'/>", '#54656f');
const PLAY_E = svg("<path d='M7 4.5v15l12-7.5z' fill='#e9edef' stroke='none'/>", '#e9edef');
const PAUSA_E = svg("<path d='M8 5v14M16 5v14'/>", '#e9edef', 3);
const PAUSA = svg("<path d='M8 5v14M16 5v14'/>", '#54656f', 3);
const DOC = svg("<path d='M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z'/><path d='M14 3v5h5'/>", '#54656f', 1.6);
const LINK = svg("<path d='M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7'/><path d='M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7'/>", '#54656f', 1.8);
const PLAY_BRANCO = svg("<path d='M8 5v14l11-7z' fill='white' stroke='none'/>", '#fff');

export const CSS_LOTE4 = `
/* chips do WhatsApp no lugar de Minhas/Não atribuídas/Todos (a aba «Todos» do Chatwoot fica escondida, mas é a que o chip «Tudo» usa) */
${P} .conversations-list-wrap > div.border-b[is-compact],${P} [data-dd-filtro-todas]{display:none!important}
${P} [data-wap-chips]{display:flex;gap:8px;padding:6px 16px 10px;overflow-x:auto;scrollbar-width:none;min-width:0;max-width:100%}
${P} [data-wap-chips] button{flex:none;height:32px;padding:0 14px;border-radius:16px;border:0;background:#f0f2f5;color:#54656f;font:500 14px/32px ${F};cursor:pointer;white-space:nowrap}
${P} [data-wap-chips] button[data-on]{background:#d9fdd3;color:#15603e}
${P} [data-wap-chips] button i{font-style:normal;margin-left:6px;font-size:12.5px;opacity:.75}
${P}[data-wap-f=nl] ${LIN}:not([data-wap-nl]),${P}[data-wap-f=esp] ${LIN}:not([data-wap-esp]),${P}[data-wap-f=sof] ${LIN}:not([data-wap-sof]){display:none!important}
@media (max-width:767px){ ${P} [data-wap-chips] button{border:1px solid #d1d7db;background:#fff;height:32px;line-height:30px} ${P} [data-wap-chips] button[data-on]{border-color:#d9fdd3;background:#d9fdd3} }
/* separador «N mensagens não lidas» */
${P} [data-wap-naolidas]{list-style:none;display:flex;justify-content:center;margin:10px -16px;padding:5px 0;background:rgba(255,255,255,.55)}
${P} [data-wap-naolidas] span{background:#fff;color:#54656f;font:500 12.5px/1 ${F};padding:6px 12px;border-radius:8px;box-shadow:0 1px .5px rgba(11,20,26,.13);text-transform:uppercase;letter-spacing:.2px}
/* cartão «Mídia, links e docs» na tela do contato */
${P} [data-wap-midia]{background:#fff;margin:0 8px 12px;border:1px solid #e9edef;border-radius:12px;padding:10px 16px 14px;cursor:default}
${P} [data-wap-midia] .t{display:flex;justify-content:space-between;align-items:center;font:500 13.5px/1.2 ${F};color:#667781;margin-bottom:10px}
${P} [data-wap-midia] .t b{font-weight:400;cursor:pointer;color:#667781;min-height:24px;display:inline-flex;align-items:center}
${P} [data-wap-midia] .g{display:flex;gap:6px}
${P} [data-wap-midia] .g a{width:72px;height:72px;border-radius:8px;background:#f0f2f5 center/cover no-repeat;display:grid;place-items:center;font:400 12px/1.2 ${F};color:#54656f;text-decoration:none;cursor:pointer;flex:none;text-align:center}
${P} [data-wap-midia] .g a[data-tipo=video]{background:#233138 ${PLAY_BRANCO} center/30px no-repeat}
${P} [data-wap-midia] .g a[data-tipo=doc],${P} [data-wap-midia] .g a[data-tipo=audio]{flex-direction:column;gap:4px;font:500 11px/1 ${F};color:#54656f;text-transform:uppercase}
@media (max-width:767px){ ${P} [data-wap-midia]{margin:8px 0 0;border:0;border-radius:0;padding:14px 24px 16px} ${P} [data-wap-midia] .t{font-size:14.5px} ${P} [data-wap-midia] .g a{width:80px;height:80px} }
/* galeria (versão 1): gaveta à direita de 440 px; no celular, tela cheia */
${P} [data-wap-galeria]{position:fixed;z-index:9998;background:#fff;display:flex;flex-direction:column;font-family:${F};color:#111b21;inset:0;left:auto;width:min(440px,100vw);box-shadow:-2px 0 12px rgba(11,20,26,.12)}
${P} [data-wap-galeria] .top{height:60px;flex:none;display:flex;align-items:center;gap:10px;padding:0 10px;border-bottom:1px solid #e9edef}
${P} [data-wap-galeria] .top .vt{width:44px;height:44px;border:0;border-radius:50%;background:transparent ${VOLTA('#3b4a54')} center/22px no-repeat;cursor:pointer;flex:none}
${P} [data-wap-galeria] .top h3{flex:1;margin:0;font:500 18px ${F};white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
${P} [data-wap-galeria] .miolo{display:flex;flex-direction:column;flex:1;min-height:0}
${P} [data-wap-galeria] .corpo{flex:1;overflow:auto}
${P} [data-wap-galeria] .abas{display:flex;border-bottom:1px solid #e9edef;flex:none}
${P} [data-wap-galeria] .abas button{flex:1;min-height:46px;border:0;background:none;font:500 14.5px ${F};color:#667781;cursor:pointer;border-bottom:3px solid transparent}
${P} [data-wap-galeria] .abas button[data-on]{color:#008069;border-bottom-color:#008069}
${P} [data-wap-galeria] .mes{padding:14px 16px 8px;font:500 13px ${F};color:#667781}
${P} [data-wap-galeria] .gr{display:grid;grid-template-columns:repeat(3,1fr);gap:3px;padding:0 3px}
${P} [data-wap-galeria] .q{aspect-ratio:1;background:#f0f2f5 center/cover no-repeat;cursor:pointer;position:relative;border:0;padding:0;display:block;width:100%}
${P} [data-wap-galeria] .q[data-t=video]::after{content:"";position:absolute;left:6px;bottom:6px;width:18px;height:18px;background:${PLAY_BRANCO} center/16px no-repeat;filter:drop-shadow(0 0 2px rgba(0,0,0,.5))}
${P} [data-wap-galeria] .vazio{padding:48px 24px;text-align:center;color:#667781;font:400 14.5px/1.4 ${F}}
${P} [data-wap-galeria] .li{display:flex;align-items:center;gap:14px;padding:10px 16px;cursor:pointer;border:0;background:none;width:100%;box-sizing:border-box;text-align:left;font-family:${F};text-decoration:none}
${P} [data-wap-galeria] .li:hover{background:#f5f6f6}
${P} [data-wap-galeria] .li .ic{width:44px;height:44px;flex:none;border-radius:8px;background:#f0f2f5 center/24px no-repeat}
${P} [data-wap-galeria] .li .ic[data-t=doc]{background-image:${DOC}}
${P} [data-wap-galeria] .li .ic[data-t=link]{background-image:${LINK}}
${P} [data-wap-galeria] .li .tx{flex:1;min-width:0}
${P} [data-wap-galeria] .li b{display:block;font:400 15.5px/1.3 ${F};color:#111b21;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
${P} [data-wap-galeria] .li small{display:block;font:400 13px/1.35 ${F};color:#667781;margin-top:2px}
${P} [data-wap-galeria] .li i{font-style:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font:400 13.5px/1.35 ${F};color:#3b4a54;margin-top:3px}
${P} [data-wap-galeria] .tc{width:44px;height:44px;flex:none;border-radius:50%;border:0;background:#e7f8f3 ${PLAY} 55% center/20px no-repeat;cursor:pointer}
${P} [data-wap-galeria] .tc[data-tocando]{background-color:#d9fdd3;background-image:${PAUSA};background-position:center}
/* visor em tela cheia */
${P} [data-wap-visor]{position:fixed;inset:0;z-index:9999;background:#0b141a;display:flex;flex-direction:column}
${P} [data-wap-visor] .top{height:56px;flex:none;display:flex;align-items:center;gap:12px;padding:0 10px;color:#e9edef;font:400 15px ${F}}
${P} [data-wap-visor] .top .n{flex:1}
${P} [data-wap-visor] .top button,${P} [data-wap-visor] .top a{width:44px;height:44px;border:0;border-radius:50%;background:transparent center/22px no-repeat;cursor:pointer;display:block}
${P} [data-wap-visor] .top button{background-image:${VOLTA('#e9edef')}}
${P} [data-wap-visor] .top a{background-image:${svg("<path d='M12 4v11'/><path d='m7 10 5 5 5-5'/><path d='M5 20h14'/>", '#e9edef')}}
${P} [data-wap-visor] .c{flex:1;min-height:0;display:grid;place-items:center;padding:8px}
${P} [data-wap-visor] .c :is(img,video){max-width:100%;max-height:100%;object-fit:contain}
${P} [data-wap-visor] .c audio{width:min(420px,90vw)}
${P} [data-wap-visor] .c .doc{color:#e9edef;font:500 16px ${F};text-decoration:none;background:#233138;padding:16px 22px;border-radius:12px}
${P} [data-wap-visor] > button{position:absolute;top:50%;width:48px;height:48px;margin-top:-24px;border:0;border-radius:50%;background:rgba(255,255,255,.12) center/22px no-repeat;cursor:pointer}
${P} [data-wap-visor] > button[data-a=ant]{left:12px;background-image:${svg("<path d='m15 18-6-6 6-6'/>", '#fff')}}
${P} [data-wap-visor] > button[data-a=prox]{right:12px;background-image:${svg("<path d='m9 18 6-6-6-6'/>", '#fff')}}
${P} [data-wap-visor][data-um] > button{display:none}
/* pesquisar na conversa */
${P} [data-wap-lupa]{width:40px;height:40px;border:0;border-radius:50%;background:transparent;cursor:pointer;display:grid;place-items:center}
${P} [data-wap-lupa]::before{content:"";width:20px;height:20px;background:#54656f;-webkit-mask:${svg(LUPA, 'black')} center/20px no-repeat;mask:${svg(LUPA, 'black')} center/20px no-repeat}
${P} [data-wap-lupa]:hover{background:rgba(11,20,26,.06)}
@media (max-width:767px){ ${P} [data-wap-lupa]{display:none} }
${P} section > div.max-w-sm.fixed div.w-full:has(> span > button > .i-ph-chat-circle-dots) button[data-wap-bt=pesq]::before{background-image:${svg(LUPA, '#111b21')}!important}
${P} section > div.max-w-sm.fixed div.w-full:has(> span > button > .i-ph-chat-circle-dots) [data-wap-bt=pesq]::after{content:"Pesquisar"}
@media (min-width:768px){ ${P} [data-wap-bt=pesq]{display:none!important} }
${P} [data-wap-pesq]{position:absolute;left:0;right:0;top:0;z-index:30;height:64px;display:flex;align-items:center;padding:0 10px;background:#fff;border-bottom:1px solid #e9edef;box-sizing:border-box}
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
/* setinha ⌄ ao passar o mouse (no balão e na linha da lista) */
${P} [data-wap-chev]{position:fixed;z-index:58;width:26px;height:26px;border:0;border-radius:50%;cursor:pointer;display:none;place-items:center;background:radial-gradient(circle at 50% 50%,rgba(255,255,255,.95) 55%,rgba(255,255,255,0) 72%)}
${P} [data-wap-chev]::before{content:"";width:18px;height:18px;background:#8696a0;-webkit-mask:${SETA} center/18px no-repeat;mask:${SETA} center/18px no-repeat}
${P} [data-wap-chev][data-on]{display:grid}
/* menus de clique direito enxutos */
${P} [data-wap-ctx]{border-radius:12px!important;box-shadow:0 2px 5px rgba(11,20,26,.26),0 2px 10px rgba(11,20,26,.16)!important;border:0!important;padding:8px 0!important;min-width:200px!important}
${P} [data-wap-ctx] [data-wap-oculto]{display:none!important}
${P}[data-wap-resp-auto] .menu-container{opacity:0!important}
/* faixa «Respondendo a» como citação do WhatsApp */
${P} .reply-editor{border-left:4px solid #06cf9c!important;background:#f0f2f5!important;border-radius:7px!important;padding:6px 8px 6px 10px!important;color:#667781!important;font:400 13px/1.3 ${F}!important}
/* arrastar o balão para a direita = responder (celular) */
${P} ul.conversation-panel :is(.left-bubble,.right-bubble){touch-action:pan-y}
${P} [data-wap-arrasta]{transition:none!important}
${P} [data-wap-arrasta-ic]{position:fixed;z-index:58;width:30px;height:30px;border-radius:50%;background:#fff ${RESP} center/18px no-repeat;box-shadow:0 1px 3px rgba(11,20,26,.25);pointer-events:none;opacity:0}
/* respostas rápidas «/» */
${P} [data-wap-rr]{box-shadow:0 2px 5px rgba(11,20,26,.26),0 2px 10px rgba(11,20,26,.16)!important;border:0!important;overflow:hidden}
${P} [data-wap-rr-a]{color:#008069!important;font-weight:600!important}
/* tema escuro (cores do WhatsApp escuro); a chave fica no menu do perfil */
${D}{--wa-in:#202c33;--wa-out:#005c4b;--wa-txt:#e9edef;--wa-sub:#8696a0;--wa-cinza:#202c33;--wa-ic:#aebac1;--wa-linha:#222d34;--wa-borda:#2a3942;--wa-verde:#00a884;--wa-verde-esc:#00a884;color-scheme:dark}
${D} body,${D} #app,${D} .conversations-list-wrap,${D} .conversations-list,${D} .conversation-details-wrap,${D} section > div.max-w-sm.fixed,${D} section > div.max-w-sm.fixed .list-group,${D} [data-wap-nav]{background:#111b21!important;color:#e9edef!important}
${D} aside,${D} [data-wap-canais]{background:#202c33!important;border-color:#222d34!important}
${D} [data-wap-canais] *{color:#aebac1!important}
${D} .conversations-list-wrap > div,${D} .conversations-list-wrap h1{background:#111b21!important;border-color:#222d34!important}
${D} .conversations-list-wrap h1{color:#e9edef!important}
${D} ${LIN},${D} ${LIN} *{background-color:transparent!important;border-color:#222d34!important}
${D} ${LIN}:hover,${D} ${LIN}.active{background:#2a3942!important}
${D} .conversations-list h4{color:#e9edef!important}
${D} .conversations-list .leading-6,${D} .conversations-list .leading-6 *{color:#8696a0!important}
${D} [data-wap-chips] button{background:#202c33!important;color:#8696a0!important;border-color:#202c33!important}
${D} [data-wap-chips] button[data-on]{background:#0a332c!important;color:#00a884!important}
${D} [data-wap-busca],${D} .conversations-list-wrap input{background:#202c33!important;color:#e9edef!important}
${D} [data-wap-cab],${D} .conversation-details-wrap > div.border-b,${D} [data-wap-pesq]{background:#202c33!important;border-color:#222d34!important;color:#e9edef!important}
${D} [data-wap-cab] *{color:#e9edef}
${D} [data-wap-cab] [data-wap-sofia] .st,${D} [data-wap-cab] .text-n-slate-11{color:#8696a0!important}
${D} ul.conversation-panel{background-color:#0b141a!important;background-image:none!important}
${D} .left-bubble{background:#202c33!important;color:#e9edef!important}
${D} .right-bubble:not([class~="bg-n-solid-amber"]){background:#005c4b!important;color:#e9edef!important}
${D} .right-bubble[class~="bg-n-solid-amber"]{background:#3b3320!important;color:#e9d9a6!important}
${D} :is(.left-bubble,.right-bubble) .prose,${D} :is(.left-bubble,.right-bubble) .prose *{color:#e9edef!important}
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
${D} [data-wap-naolidas]{background:rgba(255,255,255,.04)!important}
${D} [data-wap-naolidas] span,${D} [data-wap-dataflut],${D} [data-wap-chev]{background:#182229!important;color:#8696a0!important}
${D} [data-wap-galeria] .tc{background:#103529 ${PLAY_E} 55% center/20px no-repeat}
${D} [data-wap-galeria] .tc[data-tocando]{background-color:#1d5a3c;background-image:${PAUSA_E};background-position:center}
${D} [data-wap-pesq] .pill{background:#2a3942}
${D} [data-wap-pesq] input{color:#e9edef!important}
${D} [data-wap-rr-a]{color:#00a884!important}
${D} [data-wap-tema] .seg button[data-on]{background:#1daa61;color:#fff}
`.trim();

/**
 * Funções puras do lote 4 (testadas com `new Function`; no navegador entram no MESMO bloco do modo, como `L4`).
 * Nada aqui toca o DOM. Textos e datas em português sem depender de Intl (o resultado é o mesmo em qualquer navegador).
 */
export const LOGICA_LOTE4_JS = String.raw`
  var MESES = ['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
  var DIAS = ['dom','seg','ter','qua','qui','sex','sáb'];
  var OCULTAR = ['Deixar pendente','Adiar','Prioridade','Atribuir etiqueta','Atribuir time','Copiar link da conversa','Excluir conversa','Copiar link para a mensagem','Excluir'];
  var RENOMEAR = { 'Marcar como resolvida': 'Arquivar conversa', 'Marcar como aberta': 'Desarquivar conversa', 'Reabrir conversa': 'Desarquivar conversa', 'Responder mensagem': 'Responder', 'Atribuir Agente': 'Passar para outra atendente' };
  var ARQUIVADAS = { 'Resolvidas': 'Arquivadas', 'Resolvida': 'Arquivada', 'Resolvido': 'Arquivado' };
  function tira(t){ return String(t == null ? '' : t).replace(/^\s+|\s+$/g, ''); }
  function semAcento(s){ return String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
  // lista: o que cada chip conta e filtra
  function marcasDaConversa(c){
    if (!c) return { nl: false, esp: false, sof: false };
    var l = c.last_non_activity_message, ls = c.labels || [];
    return { nl: Number(c.unread_count || 0) > 0, esp: !!(l && l.message_type === 0 && !l.private), sof: ls.indexOf('sofia-atendendo') >= 0 };
  }
  function trocaArquivada(t){ var k = tira(t); return Object.prototype.hasOwnProperty.call(ARQUIVADAS, k) ? ARQUIVADAS[k] : ''; }
  // título da aba: «(3) Conversas»; sem não lidas, o título original (nunca empilha parênteses)
  function tituloComContagem(titulo, total){
    var base = String(titulo || '').replace(/^\(\d+\)\s*/, '');
    return Number(total) > 0 ? '(' + Number(total) + ') ' + base : base;
  }
  // separador «N não lidas»: o índice (entre as mensagens do paciente) da 1ª não lida; -1 quando não há como saber
  function posSeparador(entrantes, naoLidas){ var n = Number(naoLidas) || 0; return n > 0 && n <= entrantes ? entrantes - n : -1; }
  function textoNaoLidas(n){ return n + (n === 1 ? ' mensagem não lida' : ' mensagens não lidas'); }
  // menus de clique direito: o que fazer com cada item
  function rotuloMenu(t){
    var k = tira(t);
    if (OCULTAR.indexOf(k) >= 0) return { acao: 'ocultar', texto: '' };
    if (Object.prototype.hasOwnProperty.call(RENOMEAR, k)) return { acao: 'renomear', texto: RENOMEAR[k] };
    return { acao: '', texto: '' };
  }
  function ehResponder(t){ return /^Responder( mensagem)?$/.test(tira(t)); }
  function ehAtalho(t){ return /^\/[a-z0-9-]+/i.test(tira(t)); }
  // arrastar o balão: 'h' (horizontal para a direita = responder), 'v' (rolagem) ou '' (ainda pequeno)
  function direcaoDoToque(dx, dy){ if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return ''; return dx > 0 && Math.abs(dx) > Math.abs(dy) ? 'h' : 'v'; }
  function deslocamento(dx){ return Math.max(0, Math.min(Number(dx) || 0, 90)); }
  function opacidadeIcone(dx){ return Math.min(1, deslocamento(dx) / 60); }
  function respondeAoSoltar(dx){ return deslocamento(dx) >= 60; }
  // mídia: o que é cada anexo (os dados vêm de /conversations/<id>/attachments, mais recente primeiro)
  function ehVisual(a){ return !!a && (a.file_type === 'image' || a.file_type === 'video'); }
  function ehAudio(a){ return !!a && a.file_type === 'audio'; }
  function ehDocumento(a){ return !!a && !ehVisual(a) && !ehAudio(a); }
  function extDe(a){ var e = (a && a.extension) || String((a && a.data_url) || '').split('?')[0].split('.').pop() || 'doc'; return String(e).slice(0, 4).toUpperCase(); }
  // quais anexos aparecem no cartão do contato (índices da lista): fotos/vídeos e docs; só áudio na conversa = os áudios
  function indicesDoCartao(lista){
    var vis = [], docs = [], aud = [], i;
    for (i = 0; i < lista.length; i++) { if (ehVisual(lista[i])) vis.push(i); else if (ehAudio(lista[i])) aud.push(i); else docs.push(i); }
    var q = vis.concat(docs); if (!q.length) q = aud;
    return q.slice(0, 4);
  }
  function mesmoDia(a, b){ return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
  function mesRotulo(tsSeg, agoraMs){
    var d = new Date(Number(tsSeg || 0) * 1000), h = new Date(agoraMs);
    if (d.getMonth() === h.getMonth() && d.getFullYear() === h.getFullYear()) return 'Este mês';
    var m = MESES[d.getMonth()]; m = m.charAt(0).toUpperCase() + m.slice(1);
    return d.getFullYear() === h.getFullYear() ? m : m + ' de ' + d.getFullYear();
  }
  function diaRotulo(tsSeg, agoraMs){
    var d = new Date(Number(tsSeg || 0) * 1000), h = new Date(agoraMs), o = new Date(agoraMs); o.setDate(h.getDate() - 1);
    if (mesmoDia(d, h)) return 'Hoje';
    if (mesmoDia(d, o)) return 'Ontem';
    var dd = String(d.getDate()); if (dd.length < 2) dd = '0' + dd; var mm = String(d.getMonth() + 1); if (mm.length < 2) mm = '0' + mm;
    return DIAS[d.getDay()] + ' ' + dd + '/' + mm;
  }
  function horaDe(tsSeg){ var d = new Date(Number(tsSeg || 0) * 1000), h = String(d.getHours()), m = String(d.getMinutes()); return (h.length < 2 ? '0' + h : h) + ':' + (m.length < 2 ? '0' + m : m); }
  function kbTexto(n){ n = Number(n) || 0; if (!n) return ''; if (n > 1048576) return (n / 1048576).toFixed(1).replace('.', ',') + ' MB'; return Math.max(1, Math.round(n / 1024)) + ' kB'; }
  function quemDe(a){ var s = (a && a.sender) || {}; if (s.type === 'contact' || s.contact_type) return 'Paciente'; return String(s.name || 'Clínica').split(' ')[0]; }
  // grupos de itens vizinhos com o mesmo rótulo (por mês): [{ k: 'Este mês', ids: [0, 1, 2] }]
  function agrupar(lista, rotulo){
    var g = [];
    for (var i = 0; i < lista.length; i++) { var k = rotulo(lista[i]), u = g[g.length - 1]; if (u && u.k === k) u.ids.push(i); else g.push({ k: k, ids: [i] }); }
    return g;
  }
  // a transcrição do áudio é a nota privada «Transcrição do áudio»; ela nasce DEPOIS dos áudios, na ordem deles (áudio A, áudio B, nota A, nota B) e não traz o id do áudio.
  // Só casa quando não há dúvida: num trecho de áudios e notas seguidos todo áudio tem de ter a sua nota (sobrou áudio sem nota = nenhum do trecho casa);
  // nota sem áudio antes dela é de áudio mais antigo e fica de fora. Qualquer outra mensagem quebra o trecho; atividade (message_type 2) não conta.
  function temAnexoAudio(m){
    var as = (m && m.attachments) || [];
    for (var i = 0; i < as.length; i++) if (as[i] && as[i].file_type === 'audio') return true;
    return false;
  }
  // só o áudio do PACIENTE (message_type 0) é transcrito; o áudio da clínica não ganha nota e não entra na conta (é pulado)
  function ehAudioMsg(m){ return !!m && !m.private && m.message_type === 0 && temAnexoAudio(m); }
  function ehNotaTranscricao(m){ return !!m && m.private === true && /Transcrição do áudio/i.test(String(m.content || '')); }
  function textoDaNota(t){
    var s = String(t || ''), i = s.search(/Transcrição do áudio:?/i); if (i < 0) return '';
    var r = s.slice(i).replace(/^Transcrição do áudio:?/i, ''), a = r.indexOf('«'), z = r.lastIndexOf('»');
    return tira(a >= 0 && z > a ? r.slice(a + 1, z) : r.replace(/^[\s"]+|[\s"]+$/g, ''));
  }
  function transcricaoDe(msgs, messageId){
    var fila = [], achados = [], alvo = null, tem = false;
    function fecha(){ if (!fila.length) for (var k = 0; k < achados.length; k++) if (achados[k].audio === messageId) alvo = achados[k].nota; fila = []; achados = []; }
    for (var i = 0; i < msgs.length; i++) {
      var m = msgs[i]; if (m.message_type === 2 || (m.message_type === 1 && !m.private && temAnexoAudio(m))) continue;
      if (ehAudioMsg(m)) { fila.push(m.id); if (m.id === messageId) tem = true; }
      else if (ehNotaTranscricao(m)) { if (fila.length) achados.push({ nota: m, audio: fila.shift() }); }
      else fecha();
    }
    fecha();
    return tem && alvo ? textoDaNota(alvo.content) : '';
  }
  function linksDe(msgs){
    var out = [];
    for (var i = 0; i < msgs.length; i++) {
      var m = msgs[i]; if (m.private) continue;
      var us = String(m.content || '').match(/https?:\/\/[^\s<>()"']+/g) || [];
      for (var j = 0; j < us.length; j++) out.push({ url: us[j].replace(/[.,;!?]+$/, ''), created_at: m.created_at, quem: m.message_type === 0 ? 'Paciente' : 'Clínica' });
    }
    return out.reverse();
  }
  function contagemAbas(lista, links){
    var v = 0, a = 0, d = 0;
    for (var i = 0; i < lista.length; i++) { if (ehVisual(lista[i])) v++; else if (ehAudio(lista[i])) a++; else d++; }
    return { m: v, a: a, d: d, l: links.length };
  }
  // pesquisa na conversa
  function acharPosicoes(texto, consulta){
    var q = semAcento(tira(consulta)), t = semAcento(texto), out = [];
    if (!q) return out;
    var i = t.indexOf(q);
    while (i >= 0) { out.push(i); i = t.indexOf(q, i + q.length); }
    return out;
  }
  function volta(i, n){ return n > 0 ? ((i % n) + n) % n : -1; }
  function rotuloVisor(i, n){ return n > 1 ? (i + 1) + ' de ' + n : ''; }
  function rotuloAchado(i, n, tem){ return n > 0 ? (i + 1) + ' de ' + n : (tem ? 'nada' : ''); }
  return { semAcento: semAcento, marcasDaConversa: marcasDaConversa, trocaArquivada: trocaArquivada, tituloComContagem: tituloComContagem, posSeparador: posSeparador, textoNaoLidas: textoNaoLidas, rotuloMenu: rotuloMenu, ehResponder: ehResponder, ehAtalho: ehAtalho, direcaoDoToque: direcaoDoToque, deslocamento: deslocamento, opacidadeIcone: opacidadeIcone, respondeAoSoltar: respondeAoSoltar, ehVisual: ehVisual, ehAudio: ehAudio, ehDocumento: ehDocumento, extDe: extDe, indicesDoCartao: indicesDoCartao, mesRotulo: mesRotulo, diaRotulo: diaRotulo, horaDe: horaDe, kbTexto: kbTexto, quemDe: quemDe, agrupar: agrupar, transcricaoDe: transcricaoDe, linksDe: linksDe, contagemAbas: contagemAbas, acharPosicoes: acharPosicoes, volta: volta, rotuloVisor: rotuloVisor, rotuloAchado: rotuloAchado };
`;

/** O que entra no `menu.js` no lugar de `__LOTE4__`: as funções puras (`L4`) e a cola com o DOM. */
export const logicaLote4Js = () => `var L4 = (function(){${LOGICA_LOTE4_JS}})();\n${GLUE_LOTE4_JS}`;
