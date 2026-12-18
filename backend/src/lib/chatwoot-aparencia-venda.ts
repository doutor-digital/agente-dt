/**
 * Aparência «WhatsApp Web» — ARRUMAÇÃO PARA A VENDA do CRM Atende (prévia aprovada pelo João em 18/12/2026: «Pode subir pra prod»; avaliação em ~/Documentos/Relatorios/avaliacao-front-crm-2026-12-18).
 * Só TELA: nada aqui grava no Chatwoot nem chama a API. Só vale com a escolha «WhatsApp Web» (html[data-dd-wap]); em «Atual» nada muda e, ao voltar para «Atual», tudo o que este módulo trocou é desfeito.
 *
 *  1. UM NOME POR ETAPA nos pedaços que são do Chatwoot (a ficha, o campo «Etapa») e no menu ☰ (as etiquetas `etapa-…` viram o nome da etapa). Os pedaços nossos (menu «Mudar a etapa», cabeçalho, chips, guia, lista do grupo)
 *     já leem a MESMA fonte (`ROTULO_DA_ETAPA`, chatwoot-etapas-molde.ts). Troca só o texto na tela: o valor guardado no cartão não muda.
 *  2. OS 4 CÍRCULOS do canto da conversa (ficha, ampliar, registros automáticos, guia) ganham um nome ao passar o mouse/focar (o do guia é o do próprio guia: «<etapa> · faltam N»); na 1ª vez de cada pessoa os nomes aparecem por alguns segundos.
 *  3. O GUIA «O que fazer agora» abre sozinho na 1ª vez de cada pessoa. O «já viu» fica no localStorage deste navegador, por usuário do Chatwoot (`dd-guia-visto:<id>`); sem usuário carregado, sem localStorage
 *     ou com o botão do guia em estado desconhecido, não abre (e não gasta a 1ª vez).
 *
 * Cuidados: CSS escopado em `html[data-dd-wap][data-dd-wa]`, sem barra invertida, sem imagem externa; nenhum innerHTML; nenhum ouvinte novo no documento; nenhum timer além do que apaga os nomes dos círculos depois de alguns segundos.
 */
import { ROTULO_DA_ETAPA, ROTULO_DA_ETIQUETA_ETAPA } from './chatwoot-etapas-molde.js';

const P = 'html[data-dd-wap][data-dd-wa]';
const J = (v: unknown): string => JSON.stringify(v);

export const CSS_VENDA = `
${P} [data-dd-vd-rot]::after{content:attr(data-dd-vd-rot);position:absolute;right:calc(100% + 8px);top:50%;transform:translate(4px,-50%);height:24px;padding:0 10px;border-radius:7px;background:#233138;color:#fff;font:500 12.5px/24px var(--dd-wa-fonte);white-space:nowrap;pointer-events:none;opacity:0;transition:opacity .15s,transform .15s;box-shadow:0 2px 8px rgba(17,27,33,.25);z-index:5}
${P} [data-dd-vd-rot]:hover::after,${P} [data-dd-vd-rot]:focus-visible::after,${P} [data-dd-vd-rot]:has(:focus-visible)::after,${P}[data-dd-vd-dica] [data-dd-vd-rot]::after{opacity:1;transform:translate(0,-50%)}
${P} [data-dd-vd-sem-busca]{display:none!important}
${P}[data-dd-vd-dica] #dd-gu:not(.ab) .pill .dica{opacity:1}
@media (prefers-reduced-motion: reduce){
${P} [data-dd-vd-rot]::after{transition:none}
}
`.trim();

/** Funções puras (testadas com `new Function`): nenhuma toca o DOM. */
export const LOGICA_VENDA_JS = String.raw`
  var VD_ROT = ${J(ROTULO_DA_ETAPA)};
  var VD_ETQ = ${J(ROTULO_DA_ETIQUETA_ETAPA)};
  function tem(o, k){ return Object.prototype.hasOwnProperty.call(o, k); }
  // o nome de exibição de um valor de etapa (o próprio valor quando não há nome à parte)
  function nomeDaEtapaTela(v){ var t = String(v == null ? '' : v).replace(/^\s+|\s+$/g, ''); return tem(VD_ROT, t) ? VD_ROT[t] : t; }
  // a etiqueta «etapa-…» (o texto que o Chatwoot mostra no menu ☰ ou o fim do endereço /label/etapa-…) -> o nome da etapa
  function nomeDaEtiqueta(slug){
    var s = String(slug == null ? '' : slug).replace(/^\s+|\s+$/g, '');
    if (!/^etapa-[^\s\/?#]+$/.test(s)) return null;
    if (tem(VD_ETQ, s)) return VD_ETQ[s];
    var n = s.replace(/^etapa-/, '').replace(/-/g, ' ');
    return n.charAt(0).toUpperCase() + n.slice(1);
  }
  // a chave do «já viu o guia», por usuário do Chatwoot; sem usuário não há chave (e o guia não abre sozinho)
  function chaveGuiaVisto(idUsuario){ var u = String(idUsuario == null ? '' : idUsuario); return /^\d+$/.test(u) ? 'dd-guia-visto:' + u : null; }
  return { nomeDaEtapaTela: nomeDaEtapaTela, nomeDaEtiqueta: nomeDaEtiqueta, chaveGuiaVisto: chaveGuiaVisto };
`;

/** A cola com o DOM. Entra no MESMO bloco do modo: usa `visualWap()` e `loja()`. */
export const GLUE_VENDA_JS = String.raw`
  var vdAtivo = false, vdNos = [], vdAttrs = [], vdFlashTimer = 0;
  function vdTexto(no, novo){
    var v = String(no.nodeValue), t = v.replace(/^\s+|\s+$/g, ''); if (!t || t === novo) return;
    if (no.__vdDepois === undefined || no.__vdDepois !== v) { no.__vdAntes = v; if (vdNos.indexOf(no) < 0) vdNos.push(no); }
    // função no replace: «$&» e afins no texto nunca viram padrão de troca
    no.__vdDepois = v.replace(t, function(){ return novo; }); no.nodeValue = no.__vdDepois;
  }
  function vdAttr(el, nome, valor){
    var antes = el.getAttribute(nome); if (antes === valor) return;
    var i, achou = false; for (i = 0; i < vdAttrs.length; i++) if (vdAttrs[i].el === el && vdAttrs[i].nome === nome) achou = true;
    if (!achou) vdAttrs.push({ el: el, nome: nome, antes: antes });
    el.setAttribute(nome, valor);
  }
  function vdNosDeTexto(raiz, f){
    if (!raiz) return;
    var w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT, null), n, l = [];
    while ((n = w.nextNode())) { if (n.parentElement && /^(SCRIPT|STYLE|NOSCRIPT)$/.test(n.parentElement.tagName)) continue; if (String(n.nodeValue).replace(/^\s+|\s+$/g, '')) l.push(n); }
    for (var i = 0; i < l.length; i++) f(l[i]);
  }
  // 1) ficha: só a linha cujo rótulo é «Etapa» (não mexe em «Situação da consulta», que é outro campo)
  function vdFicha(){
    var linhas = document.querySelectorAll('.conversation--details [data-draggable]'), i, l, caixa;
    for (i = 0; i < linhas.length; i++) {
      l = linhas[i];
      // o rótulo é o 1º texto do <span> do título (o <span> também guarda a dica «Etapa do funil…», que não conta)
      var rot = l.querySelector('h4 span'), t1 = rot && rot.firstChild && rot.firstChild.nodeType === 3 ? String(rot.firstChild.nodeValue).replace(/^\s+|\s+$/g, '') : '';
      if (t1 !== 'Etapa') continue;
      caixa = l.querySelector('.relative.w-full') || l;
      vdNosDeTexto(caixa, function(no){ var n = LVD.nomeDaEtapaTela(no.nodeValue); if (n !== String(no.nodeValue).replace(/^\s+|\s+$/g, '')) vdTexto(no, n); });
      // a busca do menu filtra pelo VALOR guardado, e a lista mostra o nome novo: digitar «Veio» ou «atendimento» dava lista vazia. As 11 opções cabem sem busca, então o campo some SÓ neste menu
      // (os outros menus da ficha, Qualificação, Situação, Categoria…, seguem com a busca: a procura é só dentro desta linha «Etapa»)
      var busca = caixa.querySelector('input.search-input'); if (busca && busca.parentElement) vdAttr(busca.parentElement, 'data-dd-vd-sem-busca', '');
    }
  }
  // 2) menu ☰: as etiquetas «etapa-…» viram o nome da etapa (a âncora é o endereço da etiqueta, não o texto)
  function vdEtiquetas(){
    var as = document.querySelectorAll('a[href*="/label/etapa-"]'), i, m, nome, alvo;
    for (i = 0; i < as.length; i++) {
      m = String(as[i].getAttribute('href')).match(/\/label\/(etapa-[^\/?#]+)/); if (!m) continue;
      nome = LVD.nomeDaEtiqueta(m[1]); if (!nome) continue;
      alvo = as[i].querySelector('.truncate') || as[i];
      vdNosDeTexto(alvo, function(no){ if (/^etapa-/.test(String(no.nodeValue).replace(/^\s+/, ''))) vdTexto(no, nome); });
      vdAttr(as[i], 'title', nome);
    }
  }
  // 3) os 4 círculos do canto da conversa: nome ao passar o mouse/focar (CSS, ::after do próprio círculo); o da ficha vive dentro do contêiner redondo
  var VD_CIRCULOS = [
    { sel: '.conversation-details-wrap > div.h-full.min-h-0 > div.absolute:has(.i-ph-user-bold)', rot: 'Ficha do paciente', aria: '.conversation-details-wrap > div.h-full.min-h-0 > div.absolute:has(.i-ph-user-bold) > button' },
    { sel: '[data-dd-wa-amplo-btn]', rot: 'Ampliar a conversa' },
    { sel: '[data-dd-wa-reg-btn]', rot: 'Registros automáticos' }
    // o 4º círculo (o guia) já traz o próprio nome ao passar o mouse: «<etapa> · faltam N» (guia.ts, com o nome novo da etapa); na 1ª vez ele fica à mostra junto com os outros
  ];
  function vdCirculos(){
    for (var i = 0; i < VD_CIRCULOS.length; i++) {
      var c = VD_CIRCULOS[i], el = document.querySelector(c.sel); if (!el) continue;
      vdAttr(el, 'data-dd-vd-rot', c.rot);
      if (c.aria) { var b = document.querySelector(c.aria); if (b && !b.getAttribute('aria-label')) vdAttr(b, 'aria-label', c.rot); }
    }
  }
  function vdUsuario(){ var s = loja(), g = s && s.getters, u = g && g.getCurrentUser; return u && u.id ? u.id : null; }
  // 4) o guia abre sozinho na 1ª vez de cada pessoa (só mostra a janela; não grava nada no Chatwoot) e os nomes dos círculos aparecem por 6 s
  function vdPrimeiraVez(){
    var chave = LVD.chaveGuiaVisto(vdUsuario()), pill = document.querySelector('#dd-gu .pill'); if (!chave || !pill || !/\/conversations\/\d+/.test(location.pathname)) return;
    var estado = pill.getAttribute('aria-expanded'); if (estado !== 'false' && estado !== 'true') return; // estado que não conheço: não gasta a 1ª vez
    try { if (localStorage.getItem(chave)) return; localStorage.setItem(chave, String(Date.now())); } catch (e) { return; }
    document.documentElement.setAttribute('data-dd-vd-dica', '');
    if (vdFlashTimer) clearTimeout(vdFlashTimer);
    vdFlashTimer = setTimeout(function(){ vdFlashTimer = 0; document.documentElement.removeAttribute('data-dd-vd-dica'); }, 6000);
    if (estado === 'false') pill.click();
  }
  function limparVenda(){
    var i; for (i = 0; i < vdNos.length; i++) { var no = vdNos[i]; if (no.__vdAntes !== undefined && no.nodeValue === no.__vdDepois) no.nodeValue = no.__vdAntes; no.__vdAntes = undefined; no.__vdDepois = undefined; }
    vdNos = [];
    for (i = 0; i < vdAttrs.length; i++) { var a = vdAttrs[i]; if (a.antes === null) a.el.removeAttribute(a.nome); else a.el.setAttribute(a.nome, a.antes); }
    vdAttrs = [];
    var ms = document.querySelectorAll('[data-dd-vd-rot]'); for (i = 0; i < ms.length; i++) ms[i].removeAttribute('data-dd-vd-rot');
    if (vdFlashTimer) { clearTimeout(vdFlashTimer); vdFlashTimer = 0; }
    document.documentElement.removeAttribute('data-dd-vd-dica');
  }
  // o que o Chatwoot/Vue já tirou da tela não fica guardado (a lista só cresce com o que está vivo)
  function vdPoda(){
    var i, v = [], a = [];
    for (i = 0; i < vdNos.length; i++) if (vdNos[i].isConnected !== false) v.push(vdNos[i]);
    for (i = 0; i < vdAttrs.length; i++) if (vdAttrs[i].el.isConnected !== false) a.push(vdAttrs[i]);
    vdNos = v; vdAttrs = a;
  }
  function atualizarVenda(){
    if (!visualWap()) { if (vdAtivo) { vdAtivo = false; limparVenda(); } return; }
    vdAtivo = true;
    try { vdPoda(); } catch (e) {}
    try { vdFicha(); } catch (e) {}
    try { vdEtiquetas(); } catch (e) {}
    try { vdCirculos(); } catch (e) {}
    try { vdPrimeiraVez(); } catch (e) {}
  }
`;

/** O que entra no `menu.js` no lugar de `__VENDA__`: as funções puras (`LVD`) e a cola com o DOM. */
export const logicaVendaJs = () => `var LVD = (function(){${LOGICA_VENDA_JS}})();${GLUE_VENDA_JS}`;
