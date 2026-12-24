/**
 * A tela «Grupos» do CRM (Chatwoot «Doutor Digital Atende») — a página (iframe do item «Grupos» do menu.js). Os grupos do WhatsApp NÃO OFICIAL que a gestão da clínica escolheu: a equipe lê e
 * responde. O visual é o do WhatsApp Web que o CRM já usa (prévia aprovada em 15/12): lista com foto, nome, «Fulano: última mensagem», hora e bolinha verde; conversa com o nome colorido e a foto de
 * quem escreveu; «Enviar no grupo por: API não oficial · 5883»; modal «Grupos que aparecem no CRM» com chave por grupo. Sem foto = as iniciais.
 *
 * Como é servida e autenticada: igual às telas Resgate/Números (`/funil/<tela>`). A página em si não traz dado nenhum (é só a moldura); a sessão chega do menu do Chatwoot por postMessage
 * (`funil:pede-sessao` → `funil-sessao`, com checagem de origem), a conta vem do `?conta=N` do iframe (só um PEDIDO: o servidor confere) e TODA chamada leva `X-CW-Token/Client/Uid`.
 * As fotos e os arquivos vêm por endereço assinado que o servidor põe na própria resposta. «Fechar» pede ao menu para fechar (`funil:fechar`; o menu esconde o «✕» dele nesta tela, marca `semX`).
 *
 * Todo texto que vem do servidor (mensagem, nome de quem escreve, nome do grupo) entra por textContent/createTextNode, NUNCA por innerHTML; o que entra por innerHTML é só o desenho dos
 * ícones (texto fixo daqui). O JavaScript não usa crase nem `${`, nem `?.`, `??` ou lookbehind (iPhone antigo derruba o script inteiro): a página é um String.raw e só `__ORIGEM_CW__` e o
 * marcador da conta são trocados.
 *
 * Avisa o menu do total de não lidas (`grupos:nao-lidas`) para a bolinha do ícone «Grupos» acompanhar o que a pessoa acabou de ler.
 */
import { comContaNaPagina } from './conta-no-navegador.js';

const PAGINA = String.raw`<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Grupos · Doutor Digital</title>
<style>
*{box-sizing:border-box}[hidden]{display:none!important}
html,body{margin:0;padding:0;height:100%}
body{background:#fff;color:#111b21;font-family:"Inter","InterVariable","Segoe UI",Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%}
button,input,textarea{font:inherit;color:inherit}
:is(button,a,input,textarea,[tabindex]):focus-visible{outline:2px solid #00a884;outline-offset:2px}
#gp{display:flex;height:100vh;height:100dvh;background:#fff}
.l{width:440px;flex:0 0 440px;border-right:1px solid #e9edef;display:flex;flex-direction:column;background:#fff;min-width:0}
.lh{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:18px 20px 10px}
.lh h1{font-size:21px;font-weight:700;margin:0}
.lh .bts{display:flex;align-items:center;gap:8px}
.esc{border:1px solid #d1d7db;background:#fff;border-radius:18px;padding:6px 12px;font-size:13px;color:#3b4a54;cursor:pointer}
.esc:hover{background:#f5f6f6}
.fechar{border:0;background:transparent;cursor:pointer;width:34px;height:34px;border-radius:50%;display:grid;place-items:center;color:#54656f}
.fechar:hover{background:rgba(11,20,26,.06)}.fechar svg{width:20px;height:20px}
.bus{margin:0 12px 8px;background:#f0f2f5;border-radius:20px;padding:0 16px;display:flex}
.bus input{flex:1;border:0;background:transparent;padding:9px 0;font-size:14.5px;outline:none;min-width:0}
.bus input::placeholder{color:#667781}
.chips{display:flex;gap:8px;padding:2px 12px 10px}
.chip{background:#f0f2f5;border:0;border-radius:16px;padding:5px 12px;font-size:13.5px;color:#54656f;cursor:pointer}
.chip.on{background:#d9fdd3;color:#008069;font-weight:600}
.rows{overflow:auto;flex:1}
.row{display:flex;gap:12px;align-items:center;padding:10px 16px;cursor:pointer;border-bottom:1px solid #f0f2f5;width:100%;background:#fff;border-left:0;border-right:0;border-top:0;text-align:left}
.row:hover{background:#f5f6f6}.row.on{background:#f0f2f5}
.av{width:48px;height:48px;border-radius:50%;background:#dfe5e7;color:#54656f;display:flex;align-items:center;justify-content:center;font-weight:600;font-size:15px;flex:0 0 48px;overflow:hidden}
.av img{width:100%;height:100%;object-fit:cover;display:block}
.rm{flex:1;min-width:0}
.r1,.r2{display:flex;justify-content:space-between;gap:8px;align-items:center}
.r2{margin-top:2px}
.nm{font-size:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tm{font-size:12px;color:#667781;white-space:nowrap}.tm.nl{color:#1fa855;font-weight:600}
.pv{font-size:14px;color:#667781;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bd{background:#25d366;color:#fff;border-radius:10px;min-width:20px;height:20px;font-size:12px;font-weight:600;display:flex;align-items:center;justify-content:center;padding:0 6px;flex:none}
.vazio{padding:28px 20px;font-size:14px;color:#667781;text-align:center}
.c{flex:1;display:flex;flex-direction:column;background:#efeae2;min-width:0}
.ch{display:flex;align-items:center;gap:12px;padding:10px 18px;background:#f0f2f5;border-bottom:1px solid #e9edef}
.ch .av{width:40px;height:40px;flex-basis:40px;font-size:13px}
.volta{display:none;border:0;background:transparent;cursor:pointer;width:34px;height:34px;border-radius:50%;place-items:center;color:#54656f}
.volta svg{width:22px;height:22px}
.cn{font-size:16px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cs{font-size:13px;color:#667781;display:flex;align-items:center;flex-wrap:wrap;gap:6px}
.api{font-weight:600;font-size:10.5px;padding:1px 6px;border-radius:4px;color:#8a5a00;background:#fbeed3}
.ms{flex:1;overflow:auto;padding:14px 7% 18px;display:flex;flex-direction:column}
.dia{align-self:center;background:#fff;color:#54656f;font-size:12.5px;padding:5px 12px;border-radius:7.5px;box-shadow:0 1px .5px rgba(11,20,26,.13);margin:10px 0 8px}
.mais{align-self:center;border:0;background:#fff;color:#008069;font-size:13px;padding:6px 14px;border-radius:14px;cursor:pointer;box-shadow:0 1px .5px rgba(11,20,26,.13);margin-bottom:6px}
.b{max-width:560px;padding:6px 7px 8px 9px;font-size:14px;line-height:20px;box-shadow:0 1px .5px rgba(11,20,26,.13);white-space:pre-wrap;word-wrap:break-word;overflow-wrap:anywhere;margin-top:3px}
.b.in{align-self:flex-start;background:#fff;border-radius:0 7.5px 7.5px 7.5px}
.b.out{align-self:flex-end;background:#d9fdd3;border-radius:7.5px 0 7.5px 7.5px}
.b.seg{border-radius:7.5px}
.lin{display:flex;gap:8px;align-items:flex-start;align-self:flex-start;max-width:min(600px,100%)}
.pf{width:28px;height:28px;border-radius:50%;flex:0 0 28px;margin-top:4px;background:#dfe5e7;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:600;color:#54656f;overflow:hidden}
.pf img{width:100%;height:100%;object-fit:cover;display:block}
.pf.vazio{visibility:hidden}
.qm{font-size:12.8px;font-weight:600;margin-bottom:1px}.qm.eu{color:#067a5a}
.mt{float:right;margin:6px 0 -4px 12px;font-size:11px;color:#667781}
.cit{border-left:3px solid #06cf9c;background:rgba(11,20,26,.05);border-radius:4px;padding:3px 8px;margin:2px 0 4px;font-size:12.5px;line-height:17px;color:#54656f;white-space:pre-wrap}
.cit b{display:block;font-size:12px;color:#067a5a}
.b a{color:#027eb5;text-decoration:underline}
.mid{display:block;max-width:100%;max-height:320px;border-radius:6px;margin:2px 0 4px;cursor:zoom-in;background:#f0f2f5;min-width:120px;min-height:60px}
.b audio{display:block;width:260px;max-width:100%;margin:2px 0 4px}
.b video{display:block;max-width:100%;max-height:320px;border-radius:6px;margin:2px 0 4px;background:#000}
.doc{display:flex;align-items:center;gap:8px;background:rgba(11,20,26,.05);border-radius:6px;padding:8px 10px;margin:2px 0 4px;color:#111b21!important;text-decoration:none!important}
.doc small{color:#667781;display:block}
.aviso{align-self:center;color:#667781;font-size:13px;padding:14px}
.cp{background:#f0f2f5;padding:6px 16px 10px}
.via{font-size:12px;color:#667781;margin:0 0 6px 4px}.via b{color:#111b21;font-weight:600}
.ln{display:flex;gap:8px;align-items:flex-end}
.ln textarea{flex:1;border:0;background:#fff;border-radius:8px;padding:10px 12px;font-size:15px;resize:none;max-height:140px;min-height:40px;outline-offset:0;line-height:20px}
.env{width:40px;height:40px;border-radius:50%;background:#00a884;color:#fff;display:grid;place-items:center;border:0;cursor:pointer;flex:none}
.env:disabled{background:#aebac1;cursor:default}.env svg{width:18px;height:18px}
.erro{color:#c0262d;font-size:12.5px;margin:0 0 6px 4px}
.nada{flex:1;display:flex;align-items:center;justify-content:center;color:#667781;font-size:15px;padding:24px;text-align:center}
#modal{position:fixed;inset:0;background:rgba(11,20,26,.35);z-index:50;display:flex;align-items:center;justify-content:center;padding:12px}
#modal .cx{background:#fff;border-radius:12px;width:560px;max-width:100%;max-height:92vh;display:flex;flex-direction:column;box-shadow:0 12px 40px rgba(0,0,0,.18)}
#modal .mh{padding:20px 22px 8px}
#modal h2{font-size:18px;margin:0 0 4px}
#modal p{font-size:13.5px;color:#667781;margin:0}
#modal .lst{overflow:auto;padding:6px 10px;flex:1}
#modal .it{display:flex;align-items:center;gap:12px;padding:9px 12px;border-radius:8px;cursor:pointer;width:100%;background:#fff;border:0;text-align:left}
#modal .it:hover{background:#f5f6f6}
#modal .it .av{width:36px;height:36px;flex-basis:36px;font-size:12px}
#modal .itn{flex:1;min-width:0}
#modal .itn div:first-child{font-size:14.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#modal .itn div:last-child{font-size:12px;color:#667781}
#modal .sw{width:38px;height:22px;border-radius:11px;background:#d1d7db;position:relative;flex:0 0 38px}
#modal .sw::after{content:"";position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.2);transition:left .12s}
#modal .sw.on{background:#00a884}#modal .sw.on::after{left:19px}
#modal .mf{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 22px 18px;border-top:1px solid #e9edef}
#modal .mf span{font-size:13px;color:#667781}
#modal .bts2{display:flex;gap:8px}
#modal .ok{background:#00a884;color:#fff;border:none;border-radius:20px;padding:9px 20px;font-size:14px;font-weight:600;cursor:pointer}
#modal .ok:disabled{background:#aebac1;cursor:default}
#modal .nao{background:#fff;color:#3b4a54;border:1px solid #d1d7db;border-radius:20px;padding:8px 16px;font-size:14px;cursor:pointer}
@media (max-width:760px){
  .l{width:100%;flex-basis:100%;border-right:0}
  .c{display:none}
  #gp.abre .l{display:none}
  #gp.abre .c{display:flex}
  .volta{display:grid}
  .ms{padding:10px 10px 14px}
}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
</style></head><body>
<div id="gp"></div>
<script>
(function(){
  /*__CONTA_JS__*/
  var CW = __ORIGEM_CW__;
  var CORES = ['#1f7aec', '#c2185b', '#00897b', '#e65100', '#6d28d9', '#0277bd', '#ad1457', '#2e7d32'];
  var S = null, ABERTA = false, SESSAO_RUIM = null, SEM_SESSAO = false;
  var LISTA = null, ERRO_LISTA = null, ATUAL = null, MSGS = [], TEM_MAIS = false, CARREGANDO_MSGS = false, FILTRO = 'todos', BUSCA = '', ERRO_ENVIO = null, ENVIANDO = false, RASCUNHO = '';
  var GERA_LISTA = 0, GERA_MSGS = 0, MODAL = null, ULTIMA_LIDA = 0, PRESO = true;
  var RAIZ = document.getElementById('gp');

  function el(tag, cls, txt){ var e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined && txt !== null) e.textContent = txt; return e; }
  function svg(p){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>'; }
  var IC_FECHA = svg('<path d="M18 6 6 18M6 6l12 12"/>');
  var IC_VOLTA = svg('<path d="M15 18l-6-6 6-6"/>');
  var IC_ENVIA = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M2.5 20.5 22 12 2.5 3.5l.01 6.6L16 12 2.51 13.9z"/></svg>';
  function cor(k){ var h = 0, s = String(k || 'x'); for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return CORES[h % CORES.length]; }
  function iniciais(n){ var p = String(n || '').replace(/[^A-Za-zÀ-ÿ0-9 ]/g, ' ').trim().split(/\s+/); return (((p[0] || '').charAt(0)) + ((p[1] || '').charAt(0))).toUpperCase() || '?'; }
  function p2(n){ return (n < 10 ? '0' : '') + n; }
  function hora(iso){ var d = new Date(iso); return isNaN(d.getTime()) ? '' : p2(d.getHours()) + ':' + p2(d.getMinutes()); }
  function diaRot(iso){
    var d = new Date(iso); if (isNaN(d.getTime())) return '';
    var h = new Date(), a = new Date(h.getFullYear(), h.getMonth(), h.getDate()).getTime(), b = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), dif = Math.round((a - b) / 86400000);
    return dif === 0 ? 'Hoje' : dif === 1 ? 'Ontem' : p2(d.getDate()) + '/' + p2(d.getMonth() + 1) + '/' + d.getFullYear();
  }
  function quando(iso){ if (!iso) return ''; var r = diaRot(iso); return r === 'Hoje' ? hora(iso) : r; }
  function semAcento(t){ var x = String(t || '').toLowerCase(); return x.normalize ? x.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : x; }

  // foto: <img> dentro de uma bolinha; erro ou sem endereço = as iniciais (externo = CDN do WhatsApp, sem enviar o endereço desta página)
  function avatar(url, nome, cls, externo){
    var d = el('div', cls), ini = iniciais(nome);
    if (url && /^(\/api\/public\/grupos-arquivo\?|https:\/\/)/.test(url)) {
      var im = document.createElement('img'); im.alt = ''; im.decoding = 'async';
      if (externo) im.referrerPolicy = 'no-referrer';
      im.onerror = function(){ if (im.parentNode) im.parentNode.removeChild(im); d.textContent = ini; };
      im.src = url; d.appendChild(im);
    } else d.textContent = ini;
    return d;
  }
  // texto com links clicáveis (só http/https), sempre como nó de texto
  function comLinks(pai, texto){
    var re = /(https?:\/\/[^\s<>"']+)/g, i = 0, m;
    while ((m = re.exec(texto))) {
      if (m.index > i) pai.appendChild(document.createTextNode(texto.slice(i, m.index)));
      var url = m[1].replace(/[).,;!?]+$/, '');
      var a = el('a', null, url); a.setAttribute('href', url); a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener noreferrer'); pai.appendChild(a);
      i = m.index + url.length; re.lastIndex = i;
    }
    if (i < texto.length) pai.appendChild(document.createTextNode(texto.slice(i)));
  }

  // ── servidor: com o login do Chatwoot de quem está usando ──
  function cab(){ var h = { 'Content-Type': 'application/json' }; if (S) { h['X-CW-Token'] = S.token; h['X-CW-Client'] = S.client; h['X-CW-Uid'] = S.uid; } return h; }
  function pedirSessao(){ try { window.parent.postMessage({ event: 'funil:pede-sessao' }, CW); } catch (e) {} }
  function api(metodo, caminho, corpo){
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null, corte = ctl ? setTimeout(function(){ ctl.abort(); }, 25000) : null;
    return fetch(comConta(caminho), { method: metodo, headers: cab(), body: corpo === undefined ? undefined : JSON.stringify(corpo), signal: ctl ? ctl.signal : undefined }).then(function(r){
      return r.json().then(function(j){ return { status: r.status, j: j }; }, function(){ return { status: r.status, j: null }; });
    }, function(){ return { status: 0, j: null }; }).then(function(x){ if (corte) clearTimeout(corte); if (x.status === 401) SESSAO_RUIM = S ? S.token : null; return x; });
  }
  function textoDoErro(x, padrao){
    if (x.status === 0) return 'Sem resposta do servidor (a conexão caiu ou demorou demais). Tente de novo.';
    if (x.status === 401) return 'Sua sessão venceu. Entre no CRM de novo.';
    if (x.status === 404 && x.j && x.j.error === 'desligado') return 'Os Grupos não estão ligados nesta clínica.';
    return x.j && typeof x.j.error === 'string' ? x.j.error : padrao;
  }
  function avisarMenu(){ try { window.parent.postMessage({ event: 'grupos:nao-lidas', total: LISTA ? LISTA.totalNaoLidas : 0 }, CW); } catch (e) {} }

  // ── a lista ──
  function carregarLista(){
    if (!S) return Promise.resolve();
    var minha = ++GERA_LISTA;
    return api('GET', '/api/public/grupos').then(function(x){
      if (minha !== GERA_LISTA) return;
      if (x.status !== 200 || !x.j || !Array.isArray(x.j.grupos)) { ERRO_LISTA = textoDoErro(x, 'Não consegui carregar os grupos agora. Tente de novo em instantes.'); if (x.status === 404) LISTA = null; pintaTudo(); return; }
      ERRO_LISTA = null; LISTA = x.j;
      if (ATUAL && !LISTA.grupos.some(function(g){ return g.jid === ATUAL; })) { ATUAL = null; MSGS = []; }
      pintaTudo(); avisarMenu();
      // a conversa aberta nunca fica com bolinha: se o servidor ainda conta não lidas nela (chegou mensagem entre dois pedidos), marca na hora
      var aberta = grupoAtual(); if (aberta && aberta.naoLidas > 0) marcarLida(true);
    });
  }
  function filtrados(){
    var q = semAcento(BUSCA).trim();
    return (LISTA ? LISTA.grupos : []).filter(function(g){ return (FILTRO === 'todos' || g.naoLidas > 0) && (!q || semAcento(g.nome).indexOf(q) >= 0); });
  }
  function grupoAtual(){ if (!LISTA || !ATUAL) return null; for (var i = 0; i < LISTA.grupos.length; i++) if (LISTA.grupos[i].jid === ATUAL) return LISTA.grupos[i]; return null; }

  // ── as mensagens ──
  function abrir(jid){
    ATUAL = jid; MSGS = []; TEM_MAIS = false; ERRO_ENVIO = null; RASCUNHO = ''; GERA_MSGS++;
    RAIZ.classList.add('abre');
    pintaTudo();
    carregarMensagens();
  }
  function carregarMensagens(){
    if (!S || !ATUAL) return;
    var jid = ATUAL, minha = ++GERA_MSGS; CARREGANDO_MSGS = true;
    api('GET', '/api/public/grupos/mensagens?grupo=' + encodeURIComponent(jid) + '&limite=60').then(function(x){
      if (minha !== GERA_MSGS || jid !== ATUAL) return;
      CARREGANDO_MSGS = false;
      if (x.status !== 200 || !x.j || !Array.isArray(x.j.mensagens)) { ERRO_ENVIO = textoDoErro(x, 'Não consegui abrir as mensagens agora.'); pintaConversa(true); return; }
      MSGS = x.j.mensagens; TEM_MAIS = !!x.j.temMais; pintaConversa(true); marcarLida(true);
    });
  }
  function atualizarMensagens(rodada){
    if (!S || !ATUAL || CARREGANDO_MSGS || !MSGS.length) return Promise.resolve();
    var jid = ATUAL, minha = GERA_MSGS, t = Date.parse(MSGS[MSGS.length - 1].em);
    if (!isFinite(t)) return Promise.resolve();
    return api('GET', '/api/public/grupos/mensagens?grupo=' + encodeURIComponent(jid) + '&limite=100&depois=' + encodeURIComponent(new Date(t - 2000).toISOString())).then(function(x){
      if (minha !== GERA_MSGS || jid !== ATUAL || x.status !== 200 || !x.j || !Array.isArray(x.j.mensagens)) return;
      var tem = {}, novas = [];
      MSGS.forEach(function(m){ tem[m.id] = true; });
      x.j.mensagens.forEach(function(m){ if (!tem[m.id]) novas.push(m); });
      if (!novas.length) return;
      var caixa = document.getElementById('ms'), noFim = !caixa || caixa.scrollHeight - caixa.scrollTop - caixa.clientHeight < 90;
      MSGS = MSGS.concat(novas); pintaConversa(noFim);
      if (document.visibilityState === 'visible') marcarLida(true);
      // havia mais mensagens novas do que cabe num pedido (a aba ficou parada): pede o resto na hora, até 5 vezes
      if (x.j.temMais && (rodada || 0) < 5) return atualizarMensagens((rodada || 0) + 1);
    });
  }
  function carregarAnteriores(){
    if (!S || !ATUAL || !MSGS.length || CARREGANDO_MSGS) return;
    var jid = ATUAL, minha = GERA_MSGS; CARREGANDO_MSGS = true;
    api('GET', '/api/public/grupos/mensagens?grupo=' + encodeURIComponent(jid) + '&limite=60&antes=' + encodeURIComponent(MSGS[0].em)).then(function(x){
      CARREGANDO_MSGS = false;
      if (minha !== GERA_MSGS || jid !== ATUAL || x.status !== 200 || !x.j || !Array.isArray(x.j.mensagens)) return;
      var caixa = document.getElementById('ms'), altura = caixa ? caixa.scrollHeight : 0, jaTem = {}, antigas = [];
      MSGS.forEach(function(m){ jaTem[m.id] = true; });
      x.j.mensagens.forEach(function(m){ if (!jaTem[m.id]) antigas.push(m); }); // o servidor inclui o segundo da fronteira: mensagem repetida não entra
      MSGS = antigas.concat(MSGS); TEM_MAIS = !!x.j.temMais && antigas.length > 0; pintaConversa(false);
      var c2 = document.getElementById('ms'); if (c2 && caixa) c2.scrollTop = c2.scrollHeight - altura;
    });
  }
  // forcar = acabou de chegar mensagem na conversa ABERTA (ou ela acabou de abrir): marca já, sem esperar o freio de 15 s (o freio só segura a repetição à toa)
  function marcarLida(forcar){
    var g = grupoAtual(); if (!g || !S || document.visibilityState !== 'visible') return;
    if (!forcar && !g.naoLidas && Date.now() - ULTIMA_LIDA < 15000) return;
    ULTIMA_LIDA = Date.now();
    api('POST', '/api/public/grupos/lida', { grupo: g.jid }).then(function(x){
      if (x.status === 200 && grupoAtual() === g) { g.naoLidas = 0; LISTA.totalNaoLidas = LISTA.grupos.reduce(function(s, y){ return s + (y.naoLidas || 0); }, 0); pintaLista(); avisarMenu(); }
    });
  }
  function enviar(){
    var g = grupoAtual(), ta = document.getElementById('texto');
    if (!g || !ta || ENVIANDO) return;
    var texto = ta.value.replace(/^\s+|\s+$/g, '');
    if (!texto) return;
    ENVIANDO = true; ERRO_ENVIO = null; pintaCompositor();
    api('POST', '/api/public/grupos/enviar', { grupo: g.jid, texto: texto }).then(function(x){
      ENVIANDO = false;
      if (x.status === 200) { RASCUNHO = ''; ERRO_ENVIO = null; pintaCompositor(true); atualizarMensagens(); carregarLista(); return; }
      RASCUNHO = ta.value; ERRO_ENVIO = textoDoErro(x, 'Não consegui enviar agora — a mensagem NÃO saiu. Tente de novo.'); pintaCompositor();
    });
  }

  // ── o desenho ──
  function linhaDoGrupo(g){
    var b = el('button', 'row' + (g.jid === ATUAL ? ' on' : '')); b.type = 'button'; b.setAttribute('data-g', g.jid);
    b.appendChild(avatar(g.foto, g.nome, 'av'));
    var rm = el('div', 'rm'), r1 = el('div', 'r1'), r2 = el('div', 'r2');
    r1.appendChild(el('div', 'nm', g.nome)); r1.appendChild(el('div', 'tm' + (g.naoLidas ? ' nl' : ''), g.ultima ? quando(g.ultima.em) : ''));
    r2.appendChild(el('div', 'pv', g.ultima ? g.ultima.quem + ': ' + g.ultima.texto : 'Sem mensagens nos últimos 7 dias'));
    if (g.naoLidas) r2.appendChild(el('div', 'bd', g.naoLidas > 99 ? '99+' : String(g.naoLidas)));
    rm.appendChild(r1); rm.appendChild(r2); b.appendChild(rm);
    return b;
  }
  function pintaLista(){
    var rows = document.getElementById('rows'); if (!rows) return;
    while (rows.firstChild) rows.removeChild(rows.firstChild);
    var lista = filtrados();
    if (!LISTA) { rows.appendChild(el('div', 'vazio', ERRO_LISTA || (SEM_SESSAO ? 'Abra esta tela pelo menu do CRM.' : 'Carregando…'))); return; }
    if (!LISTA.grupos.length) { rows.appendChild(el('div', 'vazio', LISTA.podeEscolher ? 'Nenhum grupo escolhido ainda. Toque em «Escolher grupos».' : 'A clínica ainda não escolheu grupos. Peça à gerente.')); return; }
    if (!lista.length) { rows.appendChild(el('div', 'vazio', FILTRO === 'nao' ? 'Nenhum grupo com mensagem nova.' : 'Nenhum grupo com esse nome.')); return; }
    lista.forEach(function(g){ rows.appendChild(linhaDoGrupo(g)); });
  }
  function bolhaDe(m, seg){
    var b = el('div', 'b ' + (m.deMim ? 'out' : 'in') + (seg ? ' seg' : ''));
    if (m.deMim) { if (!seg) b.appendChild(el('div', 'qm eu', m.quem)); }
    else if (!seg) { var q = el('div', 'qm', m.quem); q.style.color = cor(m.cor); b.appendChild(q); }
    if (m.citada) { var c = el('div', 'cit'); if (m.citada.quem) c.appendChild(el('b', null, m.citada.quem)); c.appendChild(document.createTextNode(m.citada.texto || '')); b.appendChild(c); }
    var a = m.arquivo;
    if (a && a.url) {
      if (m.tipo === 'imagem') { var im = document.createElement('img'); im.className = 'mid'; im.alt = 'Imagem'; im.loading = 'lazy'; im.onload = function(){ var c = document.getElementById('ms'); if (c && PRESO) c.scrollTop = c.scrollHeight; }; im.onerror = function(){ var t = el('div', 'doc', 'Não consegui abrir a imagem agora.'); if (im.parentNode) im.parentNode.replaceChild(t, im); }; im.onclick = function(){ window.open(a.url, '_blank', 'noopener'); }; im.src = a.url; b.appendChild(im); }
      else if (m.tipo === 'audio') { var au = document.createElement('audio'); au.controls = true; au.preload = 'none'; au.src = a.url; b.appendChild(au); }
      else if (m.tipo === 'video') { var vi = document.createElement('video'); vi.controls = true; vi.preload = 'none'; vi.src = a.url; b.appendChild(vi); }
      else { var d = el('a', 'doc'); d.setAttribute('href', a.url); d.setAttribute('target', '_blank'); d.setAttribute('rel', 'noopener'); var dd = el('div'); dd.appendChild(document.createTextNode('📄 ' + (a.nome || 'Documento'))); if (a.tamanho) dd.appendChild(el('small', null, tamanho(a.tamanho))); d.appendChild(dd); b.appendChild(d); }
    } else if (a && a.grande) { b.appendChild(el('div', 'doc', '📄 ' + (a.nome || 'Arquivo') + ' — arquivo grande: abra no celular')); }
    else if (m.tipo === 'figurinha') b.appendChild(document.createTextNode('Figurinha'));
    var corpo = m.texto;
    if (corpo) { if (m.tipo === 'contato') corpo = '👤 ' + corpo; else if (m.tipo === 'local') corpo = '📍 ' + corpo; else if (m.tipo === 'enquete') corpo = '📊 ' + corpo; comLinks(b, corpo); }
    else if (m.tipo === 'contato' || m.tipo === 'local' || m.tipo === 'enquete') b.appendChild(document.createTextNode(m.tipo === 'contato' ? '👤 Contato' : m.tipo === 'local' ? '📍 Localização' : '📊 Enquete'));
    b.appendChild(el('span', 'mt', hora(m.em)));
    return b;
  }
  function tamanho(n){ return n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
  function pintaMensagens(){
    var ms = document.getElementById('ms'); if (!ms) return;
    while (ms.firstChild) ms.removeChild(ms.firstChild);
    if (TEM_MAIS) { var mais = el('button', 'mais', 'Carregar mensagens anteriores'); mais.type = 'button'; mais.setAttribute('data-mais', '1'); ms.appendChild(mais); }
    var ud = '', ant = null;
    if (!MSGS.length) ms.appendChild(el('div', 'aviso', CARREGANDO_MSGS ? 'Carregando…' : (ERRO_ENVIO && !ENVIANDO ? ERRO_ENVIO : 'Sem mensagens nos últimos 7 dias')));
    MSGS.forEach(function(m){
      var dr = diaRot(m.em); if (dr !== ud) { ms.appendChild(el('div', 'dia', dr)); ud = dr; ant = null; }
      var seg = !!(ant && ant.deMim === m.deMim && ant.quem === m.quem && ant.cor === m.cor);
      if (m.deMim) ms.appendChild(bolhaDe(m, seg));
      else {
        var lin = el('div', 'lin'), pf = avatar(m.foto, m.quem, 'pf' + (seg ? ' vazio' : ''));
        lin.appendChild(pf); lin.appendChild(bolhaDe(m, seg)); ms.appendChild(lin);
      }
      ant = m;
    });
  }
  function pintaCompositor(limpar){
    var cp = document.getElementById('cp'); if (!cp) return;
    var ta = document.getElementById('texto'), valor = limpar ? '' : (ta ? ta.value : RASCUNHO);
    while (cp.firstChild) cp.removeChild(cp.firstChild);
    var via = el('div', 'via'); via.appendChild(document.createTextNode('Enviar no grupo por: ')); via.appendChild(el('b', null, 'API não oficial' + (LISTA && LISTA.numeroFinal ? ' · ' + LISTA.numeroFinal : ''))); cp.appendChild(via);
    if (ERRO_ENVIO && MSGS.length) cp.appendChild(el('div', 'erro', ERRO_ENVIO));
    var ln = el('div', 'ln'), t = document.createElement('textarea'); t.id = 'texto'; t.rows = 1; t.placeholder = 'Mensagem para o grupo'; t.value = valor; t.maxLength = 4000;
    t.disabled = ENVIANDO || (LISTA && LISTA.podeEnviar === false);
    t.addEventListener('keydown', function(ev){ if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); enviar(); } });
    t.addEventListener('input', function(){ t.style.height = 'auto'; t.style.height = Math.min(140, t.scrollHeight) + 'px'; RASCUNHO = t.value; });
    var bt = el('button', 'env'); bt.type = 'button'; bt.setAttribute('data-enviar', '1'); bt.setAttribute('aria-label', 'Enviar'); bt.title = 'Enviar (Enter)'; bt.innerHTML = IC_ENVIA; bt.disabled = ENVIANDO || (LISTA && LISTA.podeEnviar === false);
    ln.appendChild(t); ln.appendChild(bt); cp.appendChild(ln);
    if (!ENVIANDO && document.activeElement === document.body) t.focus();
  }
  function pintaConversa(rolar){
    var c = document.getElementById('conv'); if (!c) return;
    var g = grupoAtual();
    while (c.firstChild) c.removeChild(c.firstChild);
    if (!g) { c.appendChild(el('div', 'nada', LISTA && LISTA.grupos.length ? 'Escolha um grupo na lista para ler e responder.' : '')); return; }
    var ch = el('div', 'ch'), vol = el('button', 'volta'); vol.type = 'button'; vol.setAttribute('data-volta', '1'); vol.setAttribute('aria-label', 'Voltar para a lista'); vol.innerHTML = IC_VOLTA;
    ch.appendChild(vol); ch.appendChild(avatar(g.foto, g.nome, 'av'));
    var tt = el('div'); tt.style.minWidth = '0'; tt.appendChild(el('div', 'cn', g.nome));
    var cs = el('div', 'cs'); if (g.participantes) cs.appendChild(document.createTextNode(g.participantes + ' participantes')); cs.appendChild(el('span', 'api', 'API não oficial' + (LISTA && LISTA.numeroFinal ? ' · ' + LISTA.numeroFinal : '')));
    tt.appendChild(cs); ch.appendChild(tt); c.appendChild(ch);
    var ms = el('div', 'ms'); ms.id = 'ms'; c.appendChild(ms);
    ms.addEventListener('scroll', function(){ PRESO = ms.scrollHeight - ms.scrollTop - ms.clientHeight < 90; });
    if (rolar) PRESO = true;
    var cp = el('div', 'cp'); cp.id = 'cp'; c.appendChild(cp);
    pintaMensagens(); pintaCompositor();
    if (rolar) { var m2 = document.getElementById('ms'); if (m2) m2.scrollTop = m2.scrollHeight; }
  }
  function pintaTudo(){
    if (!document.getElementById('rows')) montar();
    var h = document.querySelector('[data-esc]'); if (h) h.hidden = !(LISTA && LISTA.podeEscolher);
    pintaLista();
    if (document.getElementById('conv').getAttribute('data-g') !== String(ATUAL || '')) { document.getElementById('conv').setAttribute('data-g', String(ATUAL || '')); pintaConversa(true); }
    else if (ATUAL && !document.getElementById('ms')) pintaConversa(true);
    else { var cnv = document.getElementById('conv'); if (cnv && !ATUAL) pintaConversa(false); }
    if (!ATUAL) RAIZ.classList.remove('abre');
  }
  function montar(){
    while (RAIZ.firstChild) RAIZ.removeChild(RAIZ.firstChild);
    var l = el('div', 'l'), lh = el('div', 'lh'); lh.appendChild(el('h1', null, 'Grupos'));
    var bts = el('div', 'bts'), esc = el('button', 'esc', 'Escolher grupos'); esc.type = 'button'; esc.setAttribute('data-esc', '1'); esc.hidden = true; bts.appendChild(esc);
    var fe = el('button', 'fechar'); fe.type = 'button'; fe.setAttribute('data-fechar', '1'); fe.title = 'Fechar (Esc)'; fe.setAttribute('aria-label', 'Fechar (Esc)'); fe.innerHTML = IC_FECHA; bts.appendChild(fe);
    lh.appendChild(bts); l.appendChild(lh);
    var bus = el('div', 'bus'), inp = document.createElement('input'); inp.type = 'search'; inp.placeholder = 'Pesquisar grupo'; inp.setAttribute('aria-label', 'Pesquisar grupo'); inp.id = 'busca';
    inp.addEventListener('input', function(){ BUSCA = inp.value; pintaLista(); });
    bus.appendChild(inp); l.appendChild(bus);
    var chips = el('div', 'chips');
    [['todos', 'Todos'], ['nao', 'Não lidas']].forEach(function(f){ var c = el('button', 'chip' + (FILTRO === f[0] ? ' on' : ''), f[1]); c.type = 'button'; c.setAttribute('data-filtro', f[0]); chips.appendChild(c); });
    l.appendChild(chips);
    var rows = el('div', 'rows'); rows.id = 'rows'; l.appendChild(rows);
    var c = el('div', 'c'); c.id = 'conv'; c.setAttribute('data-g', '');
    RAIZ.appendChild(l); RAIZ.appendChild(c);
  }

  // ── «Escolher grupos» (só a gestão) ──
  function abrirEscolha(){
    MODAL = { carregando: true, erro: null, grupos: [], marcados: {}, original: {}, salvando: false };
    pintaModal();
    api('GET', '/api/public/grupos/disponiveis').then(function(x){
      if (!MODAL) return;
      MODAL.carregando = false;
      if (x.status !== 200 || !x.j || !Array.isArray(x.j.grupos)) { MODAL.erro = textoDoErro(x, 'Não consegui ler os grupos do WhatsApp agora.'); pintaModal(); return; }
      MODAL.grupos = x.j.grupos; x.j.grupos.forEach(function(g){ MODAL.marcados[g.jid] = !!g.ligado; MODAL.original[g.jid] = !!g.ligado; });
      pintaModal();
    });
  }
  function fecharModal(){ var m = document.getElementById('modal'); if (m && m.parentNode) m.parentNode.removeChild(m); MODAL = null; }
  function contaMarcados(){ var n = 0; if (MODAL) for (var k in MODAL.marcados) if (MODAL.marcados[k]) n++; return n; }
  function mudancas(){ var r = []; if (MODAL) MODAL.grupos.forEach(function(g){ if (MODAL.marcados[g.jid] !== MODAL.original[g.jid]) r.push({ jid: g.jid, ligado: MODAL.marcados[g.jid] }); }); return r; }
  function pintaModal(){
    var m = document.getElementById('modal');
    if (!MODAL) { if (m) m.parentNode.removeChild(m); return; }
    var lst0 = m ? m.querySelector('.lst') : null, rolagem = lst0 ? lst0.scrollTop : 0;
    if (m) m.parentNode.removeChild(m);
    m = el('div'); m.id = 'modal'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-label', 'Grupos que aparecem no CRM');
    var cx = el('div', 'cx'), mh = el('div', 'mh'); mh.appendChild(el('h2', null, 'Grupos que aparecem no CRM'));
    mh.appendChild(el('p', null, 'Os grupos do WhatsApp da unidade (API não oficial' + (LISTA && LISTA.numeroFinal ? ' · ' + LISTA.numeroFinal : '') + '). Marque os da clínica: toda a equipe vê e responde. A Sofia e os robôs nunca respondem em grupo.'));
    cx.appendChild(mh);
    var lst = el('div', 'lst');
    if (MODAL.carregando) lst.appendChild(el('div', 'vazio', 'Carregando os grupos do WhatsApp…'));
    else if (MODAL.erro && !MODAL.grupos.length) lst.appendChild(el('div', 'vazio', MODAL.erro));
    else MODAL.grupos.forEach(function(g){
      var it = el('button', 'it'); it.type = 'button'; it.setAttribute('data-jid', g.jid); it.setAttribute('role', 'switch'); it.setAttribute('aria-checked', MODAL.marcados[g.jid] ? 'true' : 'false'); it.setAttribute('aria-label', g.nome);
      it.appendChild(avatar(g.foto, g.nome, 'av', true));
      var n = el('div', 'itn'); n.appendChild(el('div', null, g.nome)); n.appendChild(el('div', null, (g.participantes ? g.participantes + ' participantes' : 'participantes não informados') + (g.soAdmins ? ' · só administradores escrevem' : ''))); it.appendChild(n);
      it.appendChild(el('div', 'sw' + (MODAL.marcados[g.jid] ? ' on' : '')));
      lst.appendChild(it);
    });
    cx.appendChild(lst);
    var mf = el('div', 'mf'), info = el('span', null, MODAL.erro && MODAL.grupos.length ? MODAL.erro : (MODAL.carregando ? '' : contaMarcados() + ' de ' + MODAL.grupos.length + ' marcados · o grupo entra com os últimos 7 dias'));
    if (MODAL.erro && MODAL.grupos.length) info.style.color = '#c0262d';
    var bts = el('div', 'bts2'), nao = el('button', 'nao', 'Cancelar'); nao.type = 'button'; nao.setAttribute('data-cancelar', '1');
    var ok = el('button', 'ok', MODAL.salvando ? 'Salvando…' : 'Salvar'); ok.type = 'button'; ok.setAttribute('data-salvar', '1'); ok.disabled = MODAL.carregando || MODAL.salvando || !mudancas().length;
    bts.appendChild(nao); bts.appendChild(ok); mf.appendChild(info); mf.appendChild(bts); cx.appendChild(mf);
    m.appendChild(cx); document.body.appendChild(m);
    lst.scrollTop = rolagem;
    if (!MODAL.carregando && !m.querySelector('[data-salvar]:focus')) { var f = m.querySelector('.it'); if (f && !rolagem && document.activeElement === document.body) f.focus(); }
  }
  function salvarEscolha(){
    if (!MODAL || MODAL.salvando) return;
    var lista = mudancas(); if (!lista.length) { fecharModal(); return; }
    MODAL.salvando = true; MODAL.erro = null; pintaModal();
    var falhas = [];
    // um grupo por vez (a importação de cada um corre por trás no servidor)
    lista.reduce(function(p, mu){
      return p.then(function(){ return api('POST', '/api/public/grupos/escolher', { jid: mu.jid, ligado: mu.ligado }).then(function(x){ if (x.status === 200) MODAL.original[mu.jid] = mu.ligado; else falhas.push(textoDoErro(x, 'Não consegui mudar um dos grupos.')); }); });
    }, Promise.resolve()).then(function(){
      if (!MODAL) return;
      MODAL.salvando = false;
      carregarLista().then(function(){
        if (!falhas.length) { fecharModal(); return; }
        MODAL.erro = falhas[0] + (falhas.length > 1 ? ' (+' + (falhas.length - 1) + ')' : ''); pintaModal();
      });
    });
  }

  // ── cliques e teclado ──
  function fechar(){ try { window.parent.postMessage({ event: 'funil:fechar' }, CW); } catch (e) {} }
  document.addEventListener('click', function(ev){
    var g = function(s){ return ev.target.closest ? ev.target.closest(s) : null; }, x;
    if (g('[data-fechar]')) { fechar(); return; }
    if (g('[data-esc]')) { abrirEscolha(); return; }
    if (g('[data-cancelar]')) { fecharModal(); return; }
    if (g('[data-salvar]')) { salvarEscolha(); return; }
    var mo = document.getElementById('modal');
    if (mo && ev.target === mo) { if (!MODAL || !MODAL.salvando) fecharModal(); return; }
    if ((x = g('#modal .it')) && MODAL && !MODAL.salvando) { var j = x.getAttribute('data-jid'); MODAL.marcados[j] = !MODAL.marcados[j]; pintaModal(); return; }
    if ((x = g('[data-filtro]'))) { FILTRO = x.getAttribute('data-filtro'); var cs = document.querySelectorAll('[data-filtro]'); for (var i = 0; i < cs.length; i++) cs[i].classList.toggle('on', cs[i].getAttribute('data-filtro') === FILTRO); pintaLista(); return; }
    if ((x = g('.row[data-g]'))) { abrir(x.getAttribute('data-g')); return; }
    if (g('[data-volta]')) { ATUAL = null; MSGS = []; RAIZ.classList.remove('abre'); pintaTudo(); return; }
    if (g('[data-mais]')) { carregarAnteriores(); return; }
    if (g('[data-enviar]')) { enviar(); return; }
  });
  document.addEventListener('keydown', function(ev){
    if (ev.key !== 'Escape') return;
    if (document.getElementById('modal')) { if (!MODAL || !MODAL.salvando) fecharModal(); return; }
    fechar();
  });
  document.addEventListener('visibilitychange', function(){ if (document.visibilityState === 'visible' && S) { carregarLista(); atualizarMensagens(); marcarLida(); } });

  // ── a sessão (do menu do Chatwoot) ──
  window.addEventListener('message', function(ev){
    if (!origemDoCrm(ev.origin) || ev.source !== window.parent) return;
    var d = ev.data;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { return; } }
    if (!d || d.event !== 'funil-sessao') return;
    var novo = d.sessao && d.sessao.token ? d.sessao : null;
    if (novo && SESSAO_RUIM && novo.token === SESSAO_RUIM) return; // a mesma sessão que a API acabou de recusar
    S = novo;
    if (S && !ABERTA) { ABERTA = true; carregarLista(); }
  });
  // lista a cada 8 s e a conversa aberta a cada 4 s, só com a tela à vista
  setInterval(function(){ if (S && ABERTA && document.visibilityState === 'visible' && !SESSAO_RUIM) carregarLista(); }, 8000);
  setInterval(function(){ if (S && ABERTA && document.visibilityState === 'visible' && ATUAL && !SESSAO_RUIM) atualizarMensagens(); }, 4000);
  montar(); pintaLista(); pintaConversa(false);
  pedirSessao(); setTimeout(function(){ if (!S) pedirSessao(); }, 1500);
  setTimeout(function(){ if (!S) { SEM_SESSAO = true; pintaLista(); } }, 6000);
})();
</script></body></html>`;

/** A página. `origemChatwoot` = a origem do Chatwoot (só ela fala com a página por postMessage). */
export function paginaDosGrupos(origemChatwoot: string): string {
  return comContaNaPagina(PAGINA.split('__ORIGEM_CW__').join(`origemDoPai(${JSON.stringify(origemChatwoot)})`));
}
