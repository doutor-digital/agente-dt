/**
 * Aparência «WhatsApp Web» — LOTE 3 (prévia aprovada pelo João em 08/12/2026: previa-lote3.js), parte «áudio e conversa»:
 *  - ÁUDIO igual ao WhatsApp do Android: foto com microfone, ▶ grande, onda com bolinha, duração embaixo, hora à direita e a
 *    transcrição solta dentro do balão (a nota «Transcrição do áudio» deixa de aparecer como nota separada);
 *  - lista da conversa sem estourar 20 px no celular (`min-width:0`);
 *  - «Rascunho:» na lista quando há texto digitado e não enviado (o Chatwoot guarda no navegador);
 *  - «Arquivar» / «Desarquivar» no lugar de «Resolver» / «Reabrir» (só o rótulo: a ação é a mesma do Chatwoot);
 *  - data flutuante ao rolar a conversa.
 *
 * Tudo escopado em `html[data-dd-wap][data-dd-wa]` (a escolha «WhatsApp Web» do menu do perfil): sem ela nada aparece e o JS desfaz o que marcou.
 * Só marca atributos e cria 1 nó nosso (a data flutuante) e 1 div de transcrição por balão: nenhuma escrita no Chatwoot.
 * Cuidados: CSS sem barra invertida (o `\00a0` virou um espaço inseparável de verdade) e só imagens `data:` embutidas.
 */
const P = 'html[data-dd-wap][data-dd-wa]';
const F = '"Segoe UI","Helvetica Neue",Helvetica,Arial,sans-serif';
const LIN = '.conversations-list .relative.flex.items-start';
const svg = (d: string, cor = '#54656f', w = 2) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='${cor}' stroke-width='${w}' stroke-linecap='round' stroke-linejoin='round'>${d}</svg>`)}")`;
const ARQ = "<rect width='20' height='5' x='2' y='3' rx='1'/><path d='M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8'/><path d='M10 12h4'/>";
const MIC = `url("data:image/svg+xml,${encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><path fill='#1daa61' d='M12 15a3.5 3.5 0 0 0 3.5-3.5v-6a3.5 3.5 0 1 0-7 0v6A3.5 3.5 0 0 0 12 15zm6.5-3.5a.9.9 0 1 0-1.8 0 4.7 4.7 0 0 1-9.4 0 .9.9 0 1 0-1.8 0 6.5 6.5 0 0 0 5.6 6.4V20H9.6a.9.9 0 1 0 0 1.8h4.8a.9.9 0 1 0 0-1.8h-1.5v-2.1a6.5 6.5 0 0 0 5.6-6.4z'/></svg>")}")`;
const PESSOA = `url("data:image/svg+xml,${encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><circle cx='12' cy='8' r='4.2' fill='#fff'/><path fill='#fff' d='M3.5 21c.6-4.6 4.2-7.3 8.5-7.3s7.9 2.7 8.5 7.3z'/></svg>")}")`;
const ONDA = (() => {
  let b = '', x = 0;
  const h = [6, 10, 16, 9, 13, 20, 11, 7, 15, 22, 12, 8, 17, 10, 6, 13, 19, 9, 14, 8, 11, 18, 7, 12, 16, 9, 6, 14, 10, 8, 12, 15, 7, 10, 13, 6];
  for (const v of h) { b += `<rect x='${x}' y='${(24 - v) / 2}' width='2' height='${v}' rx='1'/>`; x += 4.4; }
  return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${x} 24' preserveAspectRatio='none' fill='#a5b0b7'>${b}</svg>`)}")`;
})();

export const CSS_LOTE3 = `
/* a lista não estoura a tela no celular (20 px a mais hoje) */
@media (max-width:767px){ ${P} .conversations-list-wrap{min-width:0!important;max-width:100vw!important} }
/* Arquivar no lugar de Resolver */
${P} .resolve-actions[data-wap-arq] button:first-of-type > span.truncate{font-size:0!important}
${P} .resolve-actions[data-wap-arq] button:first-of-type > span.truncate::after{font-size:14px;content:"Arquivar"}
${P} .resolve-actions[data-wap-arq=des] button:first-of-type > span.truncate::after{content:"Desarquivar"}
${P} .resolve-actions[data-wap-arq] button:first-of-type::before{content:"";width:16px;height:16px;flex:none;background:currentColor;-webkit-mask:${svg(ARQ, 'black')} center/16px no-repeat;mask:${svg(ARQ, 'black')} center/16px no-repeat}
@media (max-width:767px){ ${P} [data-wap-cab] .resolve-actions[data-wap-arq] button:first-of-type::before{width:22px!important;height:22px!important;background:#54656f!important;-webkit-mask:${svg(ARQ, 'black', 2)} center/22px no-repeat!important;mask:${svg(ARQ, 'black', 2)} center/22px no-repeat!important} }
/* áudio igual ao WhatsApp: foto com microfone, ▶, onda, duração embaixo e o texto transcrito solto no balão */
${P} [data-wap-tr-nota]{display:none!important}
${P} [data-bubble-name=audio]{position:relative!important;min-width:min(330px,82vw)!important;padding:6px 8px 6px 6px!important;row-gap:0!important}
${P} [data-bubble-name=audio] .skip-context-menu{padding:0!important;width:100%;background:none!important;box-shadow:none!important}
${P} [data-bubble-name=audio] .skip-context-menu > div{display:grid!important;grid-template-columns:56px 38px minmax(0,1fr);grid-template-rows:32px 20px;column-gap:2px;align-items:center;width:100%}
${P} [data-bubble-name=audio] .skip-context-menu > div::before{content:"";grid-row:1/3;grid-column:1;width:52px;height:52px;border-radius:50%;background:${MIC} right -1px bottom -1px/20px no-repeat,${PESSOA} center 62%/34px no-repeat,#dfe5e7}
${P} [data-bubble-name=audio] .skip-context-menu > div > button:first-child{grid-row:1;grid-column:2;width:38px!important;height:32px!important;display:grid!important;place-content:center;background:none!important;color:#54656f!important}
${P} [data-bubble-name=audio] .skip-context-menu > div > button:first-child span{width:44px!important;height:44px!important;color:#54656f!important}
${P} [data-bubble-name=audio] .skip-context-menu > div > .tabular-nums{grid-row:2;grid-column:3;align-self:start;font-size:0!important;padding-left:2px}
${P} [data-bubble-name=audio] .skip-context-menu > div > .tabular-nums::after{content:attr(data-wap-dur);font:400 12px/1 ${F};color:#667781}
${P} [data-bubble-name=audio] .skip-context-menu > div > .flex-1{grid-row:1;grid-column:3;padding:0 2px 0 0!important}
${P} [data-bubble-name=audio] .skip-context-menu > div > button:not(:first-child){display:none!important}
${P} [data-bubble-name=audio] input[type=range]{-webkit-appearance:none!important;appearance:none!important;width:100%!important;height:26px!important;margin:0!important;background:${ONDA} left center/100% 24px no-repeat!important;cursor:pointer}
${P} [data-bubble-name=audio] input[type=range]::-webkit-slider-runnable-track{height:26px;background:transparent}
${P} [data-bubble-name=audio] input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:13px;height:13px;border-radius:50%;background:#54656f;margin-top:6.5px;border:0}
${P} [data-bubble-name=audio] input[type=range]::-moz-range-thumb{width:13px;height:13px;border-radius:50%;background:#54656f;border:0}
${P} [data-bubble-name=audio] > div.text-xs{order:10;margin:2px 0 0 auto!important}
${P} [data-bubble-name=audio]:not(:has([data-wap-tr])) > div.text-xs{position:absolute!important;right:8px;bottom:6px;margin:0!important}
${P} [data-bubble-name=audio] > [data-dd-aval]{order:11}
${P} [data-wap-tr]{order:9;width:100%;box-sizing:border-box;flex-basis:100%;margin:4px 4px 0;padding:0;background:none!important;font:400 15px/1.35 ${F};color:#111b21}
${P} [data-wap-tr]::before{content:'"'}
${P} [data-wap-tr]::after{content:'"'}
/* «Rascunho:» na lista */
${P} ${LIN} > div.py-3 > div.leading-6[data-wap-rasc]{display:flex!important;white-space:nowrap;overflow:hidden}
${P} ${LIN} > div.py-3 > div.leading-6[data-wap-rasc] > *{display:none!important}
${P} ${LIN} > div.py-3 > div.leading-6[data-wap-rasc][data-wap-rasc]::before{content:"Rascunho: "!important;display:inline!important;color:#1daa61!important;font-weight:600!important;padding:0!important;background:none!important;flex:none;white-space:pre}
${P} ${LIN} > div.py-3 > div.leading-6[data-wap-rasc]::after{content:attr(data-wap-rasc);overflow:hidden;text-overflow:ellipsis;min-width:0;color:#667781}
/* data flutuante ao rolar */
${P} [data-wap-dataflut]{position:fixed;z-index:25;transform:translateX(-50%);background:#fff;color:#54656f;font:500 12.5px/1 ${F};padding:6px 12px;border-radius:8px;box-shadow:0 1px .5px rgba(11,20,26,.13);pointer-events:none;opacity:0;transition:opacity .25s}
${P} [data-wap-dataflut][data-on]{opacity:1}
`.trim();

/**
 * Funções puras do lote 3 (testadas com `new Function`; no navegador entram no MESMO bloco do modo):
 *  - duracaoDe(texto): «0:03 / 0:07» -> «0:07» (parado) ou o tempo que corre (tocando); vazio enquanto o navegador ainda não sabe a duração (0:00);
 *  - textoDaTranscricao(textoDaNota): o que vem depois de «Transcrição do áudio:», sem aspas, sem a hora no fim;
 *  - rascunhosDe(json): { idDaConversa: 'texto limpo (até 120)' } só das caixas «Responder» (draft-<id>-REPLY);
 *  - rotuloArquivar(texto): 'arq' para «Resolver…», 'des' para «Reabrir…», '' para o resto.
 */
export const LOGICA_LOTE3_JS = String.raw`
  function duracaoDe(texto){
    var m = String(texto || '').match(/(\d+):(\d+)\s*\/\s*(\d+):(\d+)/); if (!m) return '';
    var pos = Number(m[1]) * 60 + Number(m[2]), tot = Number(m[3]) * 60 + Number(m[4]), v = pos > 0 ? pos : tot;
    if (!(v > 0)) return '';
    return Math.floor(v / 60) + ':' + ('0' + (v % 60)).slice(-2);
  }
  function textoDaTranscricao(nota){
    var partes = String(nota || '').split(/Transcrição do áudio:?/i);
    return String(partes[1] || '').replace(/[«»"]/g, '').replace(/\s*(?:[A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} [AP]M|\d{1,2}:\d{2})\s*$/, '').replace(/^\s+|\s+$/g, '');
  }
  function rascunhosDe(json){
    var o = {}; var d; try { d = JSON.parse(json || '{}'); } catch (e) { return o; }
    if (!d || typeof d !== 'object') return o;
    for (var k in d) {
      var m = String(k).match(/^draft-(\d+)-REPLY$/); if (!m) continue;
      var t = String(d[k] || '').replace(/[*_\u0060>#]/g, '').replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
      if (t) o[m[1]] = t.slice(0, 120);
    }
    return o;
  }
  function rotuloArquivar(texto){
    var t = String(texto || '').replace(/^\s+|\s+$/g, '');
    return /^Resolver/.test(t) ? 'arq' : /^Reabrir/.test(t) ? 'des' : '';
  }
  return { duracaoDe: duracaoDe, textoDaTranscricao: textoDaTranscricao, rascunhosDe: rascunhosDe, rotuloArquivar: rotuloArquivar };
`;

/** Cola o lote 3 dentro do JS do modo: a lógica pura vira `var L3 = (function(){ ... })();` e o que usa o DOM fica em MODO_JS. */
export const logicaLote3Js = () => `var L3 = (function(){${LOGICA_LOTE3_JS}})();`;
