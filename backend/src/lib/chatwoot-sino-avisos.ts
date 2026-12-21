/**
 * O SINO de avisos do CRM «Doutor Digital Atende» (PR B, 17/12/2026; visual aprovado pelo João na prévia «discreta»).
 *
 * Um ícone cinza, sem rótulo, no pé do trilho (logo acima da foto da pessoa; no celular, no alto da lista de conversas), com uma bolinha vermelha pequena com o número de NÃO LIDOS.
 * Abre um painel ancorado embaixo, com filtros Tudo · Não lidos · Pacientes · Agenda · Sistema, «Marcar tudo como lido» e um item por aviso. O clique no aviso abre a conversa pelo
 * ROTEADOR do Vue (nunca recarrega a página). Aviso novo URGENTE (falha, paciente esperando, Sofia passou): aviso no canto por 6 s, um som curto e, com a aba fora de vista, o aviso do
 * navegador/Windows — a permissão é pedida por um CLIQUE da pessoa («Ativar avisos do navegador»), nunca sozinha. Quem vê o quê é decidido no servidor (`controllers/crm-avisos.controller.ts`).
 *
 * SÓ LEITURA da tela. A única coisa que este bloco grava é o «lido» da própria pessoa (POST no nosso servidor); nada é enviado ao paciente, ao WhatsApp nem ao Chatwoot.
 * Consulta o servidor a cada 30 s (com o login do Chatwoot da própria pessoa, nos cabeçalhos X-CW-*). 404 «desligado» (conta fora de `CRM_AVISOS_CONTAS`): o bloco se desliga e some.
 * Bloco INDEPENDENTE dentro do `menu.js` (`;try{ … }catch(e){}`): se falhar, o menu, a assistente, o modo WhatsApp e o resto seguem. Seletores que falham «aberto» (sem o trilho, o ícone vai para o canto).
 * Chave: `CRM_AVISOS_CONTAS=1,2`. Vazia/ausente (padrão) = o bloco NÃO ENTRA no `menu.js` (o arquivo sai igual ao de antes, byte a byte).
 */
import { contasDoSino } from './crm-avisos.js';

const P = 'html[data-dd-sino]';

export const CSS_SINO_AVISOS = `
${P}{--dd-sn-erro:#d93a3a;--dd-sn-espera:#c77700;--dd-sn-equipe:#7a4fd1;--dd-sn-agenda:#2b6fd6;--dd-sn-lead:#0f8a8a;--dd-sn-verde:#1f7a55;--dd-sn-sutil:#667781;--dd-sn-fundo2:#f0f2f5;--dd-sn-linha:#e3e7eb}
${P}[data-wap-escuro] body,${P} body.dark{--dd-sn-erro:#ff8a85;--dd-sn-espera:#f5b95b;--dd-sn-equipe:#b79cf2;--dd-sn-agenda:#7fb0ff;--dd-sn-lead:#5fd1d1;--dd-sn-verde:#58d68d;--dd-sn-sutil:rgba(255,255,255,.6);--dd-sn-fundo2:rgba(255,255,255,.1);--dd-sn-linha:rgba(255,255,255,.1)}
${P} [data-dd-sino-item]{position:fixed;z-index:9991;box-sizing:border-box;width:32px;height:32px;padding:0;border:0;border-radius:8px;background:transparent;color:var(--dd-wa-texto2,#8696a0);display:grid;place-items:center;cursor:pointer}
${P} [data-dd-sino-item]:hover,${P} [data-dd-sino-item].ativo{background:var(--dd-sn-fundo2);color:var(--dd-wa-texto,#54656f)}
${P} [data-dd-sino-item]:focus-visible{outline:2px solid var(--dd-wa-foco,#25d366);outline-offset:1px}
${P} [data-dd-sino-item][hidden]{display:none}
${P} [data-dd-sino-bolinha]{position:absolute;top:1px;right:0;min-width:14px;height:14px;padding:0 3px;box-sizing:border-box;border-radius:999px;background:#e5484d;color:#fff;font:700 9px/14px var(--dd-wa-fonte,"Helvetica Neue",Arial,sans-serif);text-align:center;box-shadow:0 0 0 1.5px var(--dd-wa-lista,#fff)}
${P} [data-dd-sino-painel]{position:fixed;z-index:9990;left:68px;bottom:12px;box-sizing:border-box;height:min(640px,calc(100vh - 24px));width:min(400px,calc(100vw - 80px));display:flex;flex-direction:column;border-radius:12px;border:1px solid var(--dd-sn-linha);background:var(--dd-wa-lista,#fff);color:var(--dd-wa-texto,#111b21);box-shadow:6px 0 24px rgba(17,27,33,.14);font:14px/1.4 var(--dd-wa-fonte,"Helvetica Neue",Helvetica,Arial,sans-serif)}
${P} [data-dd-sino-painel][hidden]{display:none}
${P} [data-dd-sino-painel] .cab{display:flex;align-items:center;justify-content:space-between;padding:18px 18px 8px}
${P} [data-dd-sino-painel] .cab h2{margin:0;font-size:19px;font-weight:700}
${P} [data-dd-sino-painel] .acoes{display:flex;gap:6px;align-items:center}
${P} [data-dd-sino-painel] .lnk{border:0;background:none;color:var(--dd-sn-verde);font-size:13px;cursor:pointer;padding:4px 6px;border-radius:6px}
${P} [data-dd-sino-painel] .lnk:hover{background:var(--dd-sn-fundo2)}
${P} [data-dd-sino-painel] .x{border:0;background:none;font-size:20px;line-height:1;cursor:pointer;color:var(--dd-sn-sutil);padding:4px 8px;border-radius:6px}
${P} [data-dd-sino-painel] .chips{display:flex;gap:6px;flex-wrap:wrap;padding:2px 18px 10px}
${P} [data-dd-sino-painel] .chip{border:0;background:var(--dd-sn-fundo2);color:inherit;border-radius:999px;padding:6px 12px;font-size:13px;cursor:pointer}
${P} [data-dd-sino-painel] .chip[aria-pressed="true"]{background:var(--dd-wa-verde-claro,#d9fdd3);color:var(--dd-wa-verde-texto,#0b5e3a);font-weight:600}
${P} [data-dd-sino-painel] .lista{flex:1;overflow-y:auto;padding-bottom:12px;border-top:1px solid var(--dd-sn-linha)}
${P} [data-dd-sino-painel] .sec{padding:12px 18px 4px;font-size:12px;font-weight:700;color:var(--dd-sn-sutil);text-transform:uppercase;letter-spacing:.05em}
${P} [data-dd-sino-painel] .av{display:grid;grid-template-columns:38px 1fr auto;gap:12px;padding:11px 18px;cursor:pointer;border-bottom:1px solid var(--dd-sn-linha);align-items:start}
${P} [data-dd-sino-painel] .av:hover,${P} [data-dd-sino-painel] .av:focus-visible{background:var(--dd-wa-hover,#f5f6f6);outline:0}
${P} [data-dd-sino-painel] .ic{width:38px;height:38px;border-radius:50%;display:grid;place-items:center;background:var(--dd-sn-fundo2)}
${P} [data-dd-sino-painel] .t{font-weight:600;font-size:14.5px;margin-bottom:2px;overflow-wrap:anywhere}
${P} [data-dd-sino-painel] .av.lido .t{font-weight:500;opacity:.8}
${P} [data-dd-sino-painel] .d{font-size:13px;color:var(--dd-sn-sutil);overflow-wrap:anywhere}
${P} [data-dd-sino-painel] .h{font-size:12px;color:var(--dd-sn-sutil);text-align:right;white-space:nowrap}
${P} [data-dd-sino-painel] .ponto{display:block;width:10px;height:10px;border-radius:50%;background:#25d366;margin:6px 0 0 auto}
${P} [data-dd-sino-painel] .vazio{padding:40px 24px;text-align:center;color:var(--dd-sn-sutil)}
${P} [data-dd-sino-painel] .pe{display:flex;flex-wrap:wrap;gap:4px 12px;justify-content:space-between;align-items:center;padding:10px 18px;border-top:1px solid var(--dd-sn-linha);font-size:12.5px;color:var(--dd-sn-sutil)}
${P} [data-dd-sino-toast]{position:fixed;z-index:9995;right:22px;bottom:96px;box-sizing:border-box;width:min(340px,calc(100vw - 32px));display:grid;grid-template-columns:30px 1fr;gap:10px;padding:12px 14px;border-radius:12px;border-left:4px solid var(--dd-sn-erro);background:var(--dd-wa-lista,#fff);color:var(--dd-wa-texto,#111b21);box-shadow:0 10px 30px rgba(17,27,33,.24);font:13.5px/1.4 var(--dd-wa-fonte,"Helvetica Neue",Arial,sans-serif);cursor:pointer;transform:translateY(16px);opacity:0;transition:transform .2s,opacity .2s}
${P} [data-dd-sino-toast].on{transform:none;opacity:1}
${P} [data-dd-sino-toast] b{display:block;font-size:14px}
@media (max-width:767px){
${P} [data-dd-sino-painel]{left:8px;right:8px;width:auto;bottom:8px;height:min(640px,calc(100vh - 16px))}
${P} [data-dd-sino-toast]{right:16px;bottom:84px}
}
@media (prefers-reduced-motion:reduce){${P} [data-dd-sino-toast]{transition:none}}
`.trim();

/**
 * O JavaScript do sino. `__AGENTE__` = a origem do servidor, `__CONTAS__` = as contas ligadas. Sem crases nem «\${» aqui dentro (é um texto que o navegador recebe).
 * Tudo é montado com createElement/textContent: o texto do aviso nunca vira HTML.
 */
const SINO_JS = String.raw`(function(){
  if (window.top !== window || window.__sinoDD) return; window.__sinoDD = 1;
  var AGENTE = __AGENTE__, CONTAS = __CONTAS__, NS = 'http://www.w3.org/2000/svg';
  var CICLO_MS = 30000, TETO_MS = 20000, TOAST_MS = 6000;
  var estado = { avisos: [], naoLidos: 0, papel: '', ok: false, filtro: 'Tudo', aberto: false, iniciou: false, vistos: {}, morto: false, conta: null, gen: 0 };
  var item = null, painel = null, timer = null;

  function sessao(){
    var m = document.cookie.match(/(?:^|; )cw_d_session_info=([^;]*)/); if (!m) return null;
    try { var j = JSON.parse(decodeURIComponent(m[1])); return j['access-token'] && j.client && j.uid ? { token: j['access-token'], client: j.client, uid: j.uid } : null; } catch (e) { return null; }
  }
  function contaDaUrl(){ var m = location.pathname.match(/\/accounts\/(\d+)/); return m ? Number(m[1]) : null; }
  function ligado(){ var c = contaDaUrl(); return !estado.morto && c !== null && CONTAS.indexOf(c) >= 0 && document.documentElement.hasAttribute('data-dd-wa'); }
  function celular(){ return !(window.matchMedia && window.matchMedia('(min-width:768px)').matches); }

  // ── ícones (traços do Lucide, desenhados aqui: nada de biblioteca) ──
  var ICONES = {
    sino: ['M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9', 'M10.3 21a1.94 1.94 0 0 0 3.4 0'],
    nao_enviada: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 8v4', 'M12 16h.01'],
    esperando: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 6v6l4 2'],
    sofia_passou: ['M12 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10z', 'M20 21a8 8 0 0 0-16 0'],
    lead_anuncio: ['M3 11l18-5v12L3 14v-3z', 'M11.6 16.8a3 3 0 1 1-5.8-1.6'],
    retomar_hoje: ['M17 2l4 4-4 4', 'M3 11v-1a4 4 0 0 1 4-4h14', 'M7 22l-4-4 4-4', 'M21 13v1a4 4 0 0 1-4 4H3'],
    agenda: ['M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z', 'M16 2v4', 'M8 2v4', 'M3 10h18'],
    sistema: ['M2 2l20 20', 'M8.5 16.5a5 5 0 0 1 7 0', 'M12 20h.01']
  };
  var COR = { nao_enviada: 'var(--dd-sn-erro)', esperando: 'var(--dd-sn-espera)', sofia_passou: 'var(--dd-sn-equipe)', lead_anuncio: 'var(--dd-sn-lead)', retomar_hoje: 'var(--dd-sn-agenda)', agenda: 'var(--dd-sn-agenda)', sistema: 'var(--dd-sn-erro)' };
  function svg(nome, tam){
    var s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', String(tam || 18)); s.setAttribute('height', String(tam || 18));
    s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true');
    var tracos = ICONES[nome] || ICONES.sino;
    for (var i = 0; i < tracos.length; i++) { var p = document.createElementNS(NS, 'path'); p.setAttribute('d', tracos[i]); s.appendChild(p); }
    return s;
  }
  function el(tag, cls, t){ var e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; }

  // ── rede: só o NOSSO servidor, com o login do Chatwoot da própria pessoa ──
  function pedir(metodo, caminho, corpo){
    var s = sessao(), c = contaDaUrl(); if (!s || c === null) return Promise.reject(new Error('sem sessão'));
    var h = { 'X-CW-Token': s.token, 'X-CW-Client': s.client, 'X-CW-Uid': s.uid };
    if (corpo) h['Content-Type'] = 'application/json';
    var ctl = typeof AbortController === 'function' ? new AbortController() : null, t = ctl ? setTimeout(function(){ ctl.abort(); }, TETO_MS) : 0;
    return fetch(AGENTE + caminho + '?conta=' + c, { method: metodo, headers: h, body: corpo ? JSON.stringify(corpo) : undefined, signal: ctl ? ctl.signal : undefined })
      .then(function(r){ clearTimeout(t); return r.json().catch(function(){ return null; }).then(function(j){ return { status: r.status, j: j }; }); });
  }

  // ── hora e dia ──
  function dia(d){ return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
  function hhmm(d){ return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function quando(iso){
    var d = new Date(iso); if (isNaN(d.getTime())) return '';
    var hoje = new Date(), ontem = new Date(hoje.getTime() - 86400000);
    return dia(d) === dia(hoje) ? hhmm(d) : dia(d) === dia(ontem) ? 'ontem' : ('0' + d.getDate()).slice(-2) + '/' + ('0' + (d.getMonth() + 1)).slice(-2);
  }
  function secao(a){
    if (a.urgente && !a.lido) return 'Precisa de você agora';
    var d = new Date(a.criadoEm), hoje = new Date();
    return dia(d) === dia(hoje) ? 'Hoje' : dia(d) === dia(new Date(hoje.getTime() - 86400000)) ? 'Ontem' : 'Nos últimos dias';
  }
  function minutos(iso){ var d = new Date(iso); return isNaN(d.getTime()) ? 0 : Math.max(0, Math.round((Date.now() - d.getTime()) / 60000)); }
  function haQuanto(m){ return m < 60 ? m + ' min' : m < 1440 ? Math.floor(m / 60) + ' h' : Math.floor(m / 1440) + ' d'; }
  function titulo(a){ return a.tipo === 'esperando' ? 'Paciente esperando há ' + haQuanto(minutos(a.ocorridoEm)) : a.titulo; }

  // ── o painel ──
  var FILTROS = ['Tudo', 'Não lidos', 'Pacientes', 'Agenda', 'Sistema'], GRUPO = { 'Pacientes': 'pacientes', 'Agenda': 'agenda', 'Sistema': 'sistema' };
  function visiveis(){
    var l = estado.avisos, f = estado.filtro;
    if (f === 'Não lidos') return l.filter(function(a){ return !a.lido; });
    return GRUPO[f] ? l.filter(function(a){ return a.grupo === GRUPO[f]; }) : l;
  }
  function desenhar(){
    if (!painel) return;
    var antes = painel.querySelector('.lista'), rolagem = antes ? antes.scrollTop : 0;
    while (painel.firstChild) painel.removeChild(painel.firstChild);
    var cab = el('div', 'cab'); cab.appendChild(el('h2', '', 'Avisos'));
    var ac = el('div', 'acoes');
    var tudo = el('button', 'lnk', 'Marcar tudo como lido'); tudo.type = 'button'; tudo.setAttribute('data-sn-tudo', '1'); ac.appendChild(tudo);
    var x = el('button', 'x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Fechar'); x.setAttribute('data-sn-fechar', '1'); ac.appendChild(x);
    cab.appendChild(ac); painel.appendChild(cab);
    var chips = el('div', 'chips');
    for (var i = 0; i < FILTROS.length; i++) { var c = el('button', 'chip', FILTROS[i]); c.type = 'button'; c.setAttribute('data-sn-filtro', FILTROS[i]); c.setAttribute('aria-pressed', String(estado.filtro === FILTROS[i])); chips.appendChild(c); }
    painel.appendChild(chips);
    var lista = el('div', 'lista'), v = visiveis();
    if (!v.length) lista.appendChild(el('div', 'vazio', !estado.ok ? 'Não consegui ler os avisos agora.' : estado.naoLidos > 0 && estado.filtro !== 'Tudo' ? 'Nada nesta lista, mas há ' + estado.naoLidos + (estado.naoLidos === 1 ? ' aviso não lido' : ' avisos não lidos') + '. Toque em «Tudo» para ver.' : 'Nenhum aviso aqui. Tudo em dia!'));
    var ordem = ['Precisa de você agora', 'Hoje', 'Ontem', 'Nos últimos dias'], grupos = {};
    for (var k = 0; k < v.length; k++) { var g = secao(v[k]); (grupos[g] = grupos[g] || []).push(v[k]); }
    for (var o = 0; o < ordem.length; o++) {
      var arr = grupos[ordem[o]]; if (!arr) continue;
      lista.appendChild(el('div', 'sec', ordem[o]));
      for (var j = 0; j < arr.length; j++) lista.appendChild(linha(arr[j]));
    }
    painel.appendChild(lista); lista.scrollTop = rolagem; // refazer o painel (a cada consulta, filtro ou «lido») não joga a lista de volta ao topo
    var pe = el('div', 'pe'); pe.appendChild(el('span', '', 'Avisos somem depois de 7 dias.'));
    if (typeof Notification === 'function' && Notification.permission === 'default') { var n = el('button', 'lnk', 'Ativar avisos do navegador'); n.type = 'button'; n.setAttribute('data-sn-notificar', '1'); pe.appendChild(n); }
    var som = el('button', 'lnk', somLigado() ? 'Som: ligado' : 'Som: desligado'); som.type = 'button'; som.setAttribute('data-sn-som', '1'); pe.appendChild(som);
    painel.appendChild(pe);
  }
  function linha(a){
    var r = el('div', 'av' + (a.lido ? ' lido' : '')); r.setAttribute('data-sn-aviso', a.id); r.setAttribute('role', 'button'); r.setAttribute('tabindex', '0');
    var ic = el('div', 'ic'); ic.style.color = COR[a.tipo] || COR[a.grupo] || 'inherit'; ic.appendChild(svg(ICONES[a.tipo] ? a.tipo : (ICONES[a.grupo] ? a.grupo : 'sino'))); r.appendChild(ic);
    var corpo = el('div'); corpo.appendChild(el('div', 't', titulo(a))); corpo.appendChild(el('div', 'd', (a.contato ? a.contato + ' · ' : '') + a.texto)); r.appendChild(corpo);
    var h = el('div', 'h', quando(a.criadoEm)); if (!a.lido) h.appendChild(el('span', 'ponto')); r.appendChild(h);
    return r;
  }
  function bolinha(){
    if (!item) return;
    var b = item.querySelector('[data-dd-sino-bolinha]'), n = estado.naoLidos;
    if (!n) { if (b && b.parentNode) b.parentNode.removeChild(b); item.setAttribute('aria-label', 'Avisos'); return; }
    if (!b) { b = el('span'); b.setAttribute('data-dd-sino-bolinha', '1'); item.appendChild(b); }
    b.textContent = n > 9 ? '9+' : String(n); item.setAttribute('aria-label', 'Avisos: ' + n + ' não lido' + (n > 1 ? 's' : ''));
  }
  // abre sempre em «Tudo» se o filtro que ficou guardado esconde algum aviso não lido (nunca «Tudo em dia!» com aviso pendente)
  function filtroSemEsconderNaoLido(){
    if (estado.filtro === 'Tudo') return;
    var fora = 0, i, l = estado.avisos, v = visiveis();
    for (i = 0; i < l.length; i++) if (!l[i].lido) fora++;
    for (i = 0; i < v.length; i++) if (!v[i].lido) fora--;
    if (fora > 0) estado.filtro = 'Tudo';
  }
  function abrir(){ estado.aberto = true; painel.hidden = false; filtroSemEsconderNaoLido(); desenhar(); item.classList.add('ativo'); item.setAttribute('aria-expanded', 'true'); }
  function fechar(){ estado.aberto = false; if (painel) painel.hidden = true; if (item) { item.classList.remove('ativo'); item.setAttribute('aria-expanded', 'false'); } }

  // ── som e aviso do navegador ──
  function somLigado(){ try { return localStorage.getItem('dd-sino-som') !== 'off'; } catch (e) { return true; } }
  function bipe(){
    if (!somLigado()) return;
    try {
      var C = window.AudioContext || window.webkitAudioContext; if (!C) return;
      var c = new C(), o = c.createOscillator(), g = c.createGain();
      o.type = 'sine'; o.frequency.value = 880; g.gain.setValueAtTime(0.0001, c.currentTime); g.gain.exponentialRampToValueAtTime(0.15, c.currentTime + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 0.35);
      o.connect(g); g.connect(c.destination); o.start(); o.stop(c.currentTime + 0.4);
      o.onended = function(){ try { c.close(); } catch (e) {} };
    } catch (e) {}
  }
  function irPara(a){
    var c = contaDaUrl(); if (!a || !a.conversa || c === null) return false;
    try {
      var app = document.getElementById('app'), rt = app && app.__vue_app__ && app.__vue_app__.config.globalProperties.$router;
      if (!rt || !rt.push) return false;
      // dentro da pasta do paciente: a conversa abre ao lado da MESMA lista que a pessoa usa («Voltar» não cai em «Conversations» vazia). Pasta de agora, senão a pasta «WhatsApp»; sem pasta, o caminho de sempre
      var pasta = (location.pathname.match(/\/custom_view\/(\d+)/) || [])[1] || null;
      if (!pasta) { try { var vs = app.__vue_app__.config.globalProperties.$store.getters['customViews/getConversationCustomViews'] || []; for (var i = 0; i < vs.length; i++) if (String(vs[i].name || '').trim().toLowerCase() === 'whatsapp') { pasta = vs[i].id; break; } } catch (e2) {} }
      rt.push('/app/accounts/' + (a.conta || c) + (pasta && (!a.conta || a.conta === c) ? '/custom_view/' + pasta : '') + '/conversations/' + a.conversa); return true;
    } catch (e) { return false; }
  }
  function toast(a, mais){
    var t = el('div'); t.setAttribute('data-dd-sino-toast', '1'); t.setAttribute('role', 'status');
    var ic = el('div'); ic.style.color = COR[a.tipo] || 'var(--dd-sn-erro)'; ic.appendChild(svg(ICONES[a.tipo] ? a.tipo : 'sino', 22)); t.appendChild(ic);
    var c = el('div'); c.appendChild(el('b', '', mais > 1 ? mais + ' avisos novos' : titulo(a))); c.appendChild(document.createTextNode(mais > 1 ? 'Abra o sino para ver.' : ((a.contato ? a.contato + ' · ' : '') + a.texto))); t.appendChild(c);
    t.addEventListener('click', function(){ if (t.parentNode) t.parentNode.removeChild(t); if (mais <= 1 && irPara(a)) marcar([a.id]); else abrir(); });
    document.body.appendChild(t);
    var raf = window.requestAnimationFrame || function(f){ return setTimeout(f, 16); }; raf(function(){ t.classList.add('on'); });
    setTimeout(function(){ t.classList.remove('on'); setTimeout(function(){ if (t.parentNode) t.parentNode.removeChild(t); }, 300); }, TOAST_MS);
  }
  function notificar(a){
    try {
      if (typeof Notification !== 'function' || Notification.permission !== 'granted' || (!document.hidden && document.hasFocus && document.hasFocus())) return;
      var n = new Notification(titulo(a), { body: (a.contato ? a.contato + ' · ' : '') + a.texto, tag: 'dd-aviso-' + a.id });
      n.onclick = function(){ try { window.focus(); } catch (e) {} irPara(a); marcar([a.id]); n.close(); };
    } catch (e) {}
  }

  // ── consulta ──
  function novosUrgentes(lista){
    var novos = [];
    for (var i = 0; i < lista.length; i++) if (!estado.vistos[lista[i].id] && !lista[i].lido && lista[i].urgente) novos.push(lista[i]);
    return novos;
  }
  function consultar(){
    if (!ligado()) return;
    var gen = estado.gen;
    pedir('GET', '/api/public/avisos').then(function(r){
      if (gen !== estado.gen) return; // a resposta é de outra conta (trocou de clínica no meio): descarta
      if (r.status === 404) { estado.morto = true; limpar(); return; }
      if (r.status !== 200 || !r.j || !Array.isArray(r.j.avisos)) { estado.ok = false; return; }
      var novos = estado.iniciou ? novosUrgentes(r.j.avisos) : [];
      for (var i = 0; i < r.j.avisos.length; i++) estado.vistos[r.j.avisos[i].id] = 1;
      estado.avisos = r.j.avisos; estado.naoLidos = r.j.naoLidos || 0; estado.papel = r.j.papel || ''; estado.ok = true; estado.iniciou = true;
      bolinha(); if (estado.aberto) desenhar();
      if (novos.length) { toast(novos[0], novos.length); bipe(); for (var n = 0; n < novos.length && n < 3; n++) notificar(novos[n]); }
    }).catch(function(){ estado.ok = false; });
  }
  function marcar(ids){
    var set = {}; for (var i = 0; i < ids.length; i++) set[ids[i]] = 1;
    for (var k = 0; k < estado.avisos.length; k++) if (set[estado.avisos[k].id] && !estado.avisos[k].lido) { estado.avisos[k].lido = true; estado.naoLidos = Math.max(0, estado.naoLidos - 1); }
    bolinha(); if (estado.aberto) desenhar();
    pedir('POST', '/api/public/avisos/lido', { ids: ids }).catch(function(){});
  }
  function marcarTudo(){
    for (var k = 0; k < estado.avisos.length; k++) estado.avisos[k].lido = true;
    estado.naoLidos = 0; bolinha(); if (estado.aberto) desenhar();
    pedir('POST', '/api/public/avisos/lido', { tudo: true }).catch(function(){});
  }

  // ── cola com a tela ──
  function posicionar(){
    if (!item) return;
    if (celular()) {
      // celular: no alto da lista de conversas (entre o título e os filtros); dentro de uma conversa o ícone some para não cobrir o cabeçalho
      var dentro = /\/conversations\/\d+/.test(location.pathname);
      item.hidden = dentro; item.style.left = 'auto'; item.style.right = '84px'; item.style.top = '14px'; return;
    }
    item.hidden = false;
    // desktop: no pé do trilho, logo acima da foto da pessoa (a última seção do trilho); sem o trilho, o canto de baixo
    var as = document.querySelector('aside'), r = as && as.getBoundingClientRect(), pe = as && as.lastElementChild && as.lastElementChild.getBoundingClientRect();
    var topo = pe && pe.height > 0 && pe.top > 80 ? pe.top - 40 : window.innerHeight - 92;
    item.style.right = 'auto'; item.style.left = (r && r.width > 0 && r.right < window.innerWidth * 0.5 ? Math.round((r.width - 32) / 2) : 16) + 'px'; item.style.top = Math.max(80, Math.round(topo)) + 'px';
  }
  function criar(){
    if (item) return;
    item = el('button'); item.type = 'button'; item.setAttribute('data-dd-sino-item', '1'); item.setAttribute('aria-label', 'Avisos'); item.setAttribute('aria-haspopup', 'dialog'); item.setAttribute('aria-expanded', 'false'); item.title = 'Avisos';
    item.appendChild(svg('sino', 19));
    item.addEventListener('click', function(e){ e.preventDefault(); e.stopPropagation(); if (estado.aberto) fechar(); else abrir(); });
    document.body.appendChild(item);
    painel = el('div'); painel.setAttribute('data-dd-sino-painel', '1'); painel.setAttribute('role', 'dialog'); painel.setAttribute('aria-label', 'Avisos'); painel.hidden = true;
    painel.addEventListener('click', function(e){
      var t = e.target; if (!t || !t.closest) return;
      if (t.closest('[data-sn-fechar]')) { fechar(); return; }
      if (t.closest('[data-sn-tudo]')) { marcarTudo(); return; }
      var f = t.closest('[data-sn-filtro]'); if (f) { estado.filtro = f.getAttribute('data-sn-filtro'); desenhar(); return; }
      if (t.closest('[data-sn-notificar]')) { try { Notification.requestPermission().then(function(){ desenhar(); }); } catch (x) {} return; }
      if (t.closest('[data-sn-som]')) { try { localStorage.setItem('dd-sino-som', somLigado() ? 'off' : 'on'); } catch (x) {} desenhar(); return; }
      var av = t.closest('[data-sn-aviso]'); if (av) abrirAviso(av.getAttribute('data-sn-aviso'));
    });
    painel.addEventListener('keydown', function(e){ if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.getAttribute && e.target.getAttribute('data-sn-aviso')) { e.preventDefault(); abrirAviso(e.target.getAttribute('data-sn-aviso')); } });
    document.body.appendChild(painel);
    document.addEventListener('mousedown', fora, true); document.addEventListener('keydown', tecla, true);
    bolinha();
  }
  function abrirAviso(id){
    var a = null; for (var i = 0; i < estado.avisos.length; i++) if (estado.avisos[i].id === id) a = estado.avisos[i];
    if (!a) return;
    if (!a.lido) marcar([a.id]);
    if (a.conversa && irPara(a)) fechar();
  }
  function fora(e){ if (estado.aberto && painel && !painel.contains(e.target) && !(e.target.closest && e.target.closest('[data-dd-sino-item]'))) fechar(); }
  function tecla(e){ if (e.key === 'Escape' && estado.aberto) fechar(); }
  function limpar(){
    fechar(); clearInterval(timer); timer = null;
    document.removeEventListener('mousedown', fora, true); document.removeEventListener('keydown', tecla, true);
    var t = document.querySelectorAll('[data-dd-sino-toast]'); for (var i = 0; i < t.length; i++) if (t[i].parentNode) t[i].parentNode.removeChild(t[i]);
    if (item && item.parentNode) item.parentNode.removeChild(item); if (painel && painel.parentNode) painel.parentNode.removeChild(painel);
    item = painel = null; document.documentElement.removeAttribute('data-dd-sino');
  }
  function passada(){
    try {
      if (!ligado()) { if (item) { var morto = estado.morto; limpar(); estado.iniciou = false; estado.vistos = {}; estado.morto = morto; } return; }
      var h = document.documentElement; if (!h.hasAttribute('data-dd-sino')) h.setAttribute('data-dd-sino', '1');
      // trocou de clínica (outra conta) sem recarregar a página: começa do zero (aviso de uma conta nunca aparece na outra)
      var c = contaDaUrl(); if (c !== estado.conta) { estado.conta = c; estado.gen++; estado.avisos = []; estado.naoLidos = 0; estado.iniciou = false; estado.vistos = {}; estado.ok = false; if (item) { bolinha(); if (estado.aberto) desenhar(); if (timer) consultar(); } }
      criar(); posicionar();
      if (!timer) { timer = setInterval(consultar, CICLO_MS); consultar(); }
    } catch (e) {}
  }
  setInterval(passada, 1000); passada();
  window.addEventListener('resize', function(){ try { posicionar(); } catch (e) {} });
})();`;

/** O JavaScript do sino, pronto para ir no `menu.js`; VAZIO sem `CRM_AVISOS_CONTAS` (o menu.js então não muda um byte). `agente` = a origem do servidor, JÁ em JSON (como nos outros blocos do menu). */
export function sinoAvisosJs(agente: string, env: NodeJS.ProcessEnv = process.env): string {
  const contas = contasDoSino(env);
  if (contas.length === 0) return '';
  const seguro = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');
  // o CSS entra como uma <style> própria, criada só quando o sino liga (nada de CSS global solto)
  return `(function(){var s=document.createElement('style');s.setAttribute('data-dd-sino-estilo','1');s.textContent=${seguro(CSS_SINO_AVISOS)};(document.head||document.documentElement).appendChild(s);})();\n${SINO_JS.split('__AGENTE__').join(agente).split('__CONTAS__').join(seguro(contas))}`;
}
