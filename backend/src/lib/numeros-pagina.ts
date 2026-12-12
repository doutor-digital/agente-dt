/**
 * A tela «Números» do CRM (Chatwoot «Doutor Digital Atende») — a página (iframe do item «Números» do menu.js). SÓ para a gestão da conta: o item nem aparece
 * para a atendente e a API (`GET /api/public/funil/numeros`) recusa com 403.
 *
 * Como é servida e autenticada: igual às telas Relatórios/Métricas (`/funil/<tela>`). A página em si não traz dado nenhum (é só a moldura); a sessão chega do
 * menu do Chatwoot por postMessage (`funil:pede-sessao` → `funil-sessao`, com checagem de origem), a conta vem do `?conta=N` do iframe (só um PEDIDO: o servidor
 * confere) e TODA chamada leva `X-CW-Token/Client/Uid`. «Fechar» pede ao menu para fechar (`funil:fechar`; o menu esconde o «✕» dele nesta tela, marca `semX`).
 *
 * VISUAL (João, 11/12/2026, «lista limpa»): uma lista branca arredondada, uma linha por número, no jeito de «Aparelhos conectados» do WhatsApp. Nada de gráfico,
 * faixa, chip ou caixa de aviso. Ícone: WhatsApp verde = API oficial (Kapso); círculo escuro com o desenho menta = não oficial (Evolution). À direita: «online»
 * (verde), «parado» (âmbar), «desconectado» (vermelho) ou «sem leitura» (cinza), com a linha pequena embaixo. Atualiza sozinha a cada 5 min e no botão.
 *
 * Todo texto que vem do servidor entra por textContent (nunca innerHTML); o que entra por innerHTML é só o desenho dos ícones (texto fixo daqui). O JavaScript
 * não usa crase nem `${`, nem `?.`, `??` ou lookbehind (iPhone antigo derruba o script inteiro): a página é um String.raw e só `__ORIGEM_CW__` e o marcador
 * da conta são trocados.
 */
import { comContaNaPagina } from './conta-no-navegador.js';

const PAGINA = String.raw`<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Números · Doutor Digital</title>
<style>
*{box-sizing:border-box}[hidden]{display:none!important}
html,body{margin:0;padding:0;min-height:100%}
body{background:#f0f2f5;color:#111b21;font-family:"Inter","InterVariable","Segoe UI",Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%}
h1,p{margin:0}
#dd-num{min-height:100vh;display:flex;flex-direction:column}
.topo{height:64px;flex:none;display:flex;align-items:center;gap:12px;padding:0 20px 0 28px;background:#fff;border-bottom:1px solid #e9edef}
.topo h1{font-size:19px;line-height:1.2;font-weight:600;color:#111b21}
.topo .esp{flex:1}
.topo button{border:0;background:transparent;cursor:pointer;width:40px;height:40px;border-radius:50%;display:grid;place-items:center;color:#54656f}
.topo button:hover{background:rgba(11,20,26,.06)}.topo button svg{width:20px;height:20px}
.topo .atualizar.girando svg{animation:ddGira .7s linear}@keyframes ddGira{to{transform:rotate(360deg)}}
:is(button,a):focus-visible{outline:2px solid #00a884;outline-offset:2px}
.corpo{flex:1;padding:48px 24px}
.col{max-width:640px;margin:0 auto;animation:ddSobe .3s ease-out both}
@keyframes ddSobe{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
.rot{padding:0 4px 10px;font-size:14px;font-weight:500;color:#008069}
.rot:not(:first-child){margin-top:28px}
.lista{background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 1px 2px rgba(11,20,26,.06)}
.linha{display:grid;grid-template-columns:44px 1fr auto 18px;align-items:center;gap:16px;padding:16px 20px;text-decoration:none;color:inherit;transition:background .12s}
.linha+.linha{border-top:1px solid #f0f2f5}
a.linha:hover{background:#f5f6f6}
.ic{width:44px;height:44px;border-radius:50%;display:grid;place-items:center}
.ic.wa{background:#25d366;color:#fff}.ic.wa svg{width:24px;height:24px}
.ic.evo{background:#1d1d1d}.ic.evo svg{width:30px;height:30px}
.n{font-size:16px;line-height:1.3;font-weight:500;font-variant-numeric:tabular-nums}
.c{margin-top:2px;font-size:13.5px;line-height:1.3;color:#667781}
.st{text-align:right}
.st b{display:inline-flex;align-items:center;gap:6px;font-size:14px;font-weight:500;color:#008069}
.st b::before{content:"";width:8px;height:8px;border-radius:50%;background:#25d366}
.parado .st b{color:#a86a00}.parado .st b::before{background:#f0a400}
.desconectado .st b{color:#c0262d}.desconectado .st b::before{background:#e5484d}
.sem-leitura .st b{color:#667781}.sem-leitura .st b::before{background:#aebac1}
.st span{display:block;margin-top:2px;font-size:12.5px;color:#8696a0}
.seta{width:18px;height:18px;color:#aebac1;transition:color .12s,transform .12s}
a.linha:hover .seta{color:#00a884;transform:translate(1px,-1px)}
.rod{padding:14px 4px 0;font-size:12.5px;color:#8696a0}
.vazio{padding:28px 20px;font-size:14px;color:#667781;text-align:center}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
@media (max-width:600px){.corpo{padding:20px 12px}.topo{padding:0 8px 0 16px}.topo h1{font-size:17px}.linha{grid-template-columns:44px 1fr 18px;gap:2px 16px}.st{grid-column:2;grid-row:2;text-align:left;margin-top:6px}}
</style></head><body>
<section id="dd-num" aria-label="Números conectados">
<header class="topo"><h1>Números conectados</h1><div class="esp"></div><button type="button" class="atualizar" data-atualizar title="Atualizar" aria-label="Atualizar"></button><button type="button" data-fechar title="Fechar (Esc)" aria-label="Fechar (Esc)"></button></header>
<div class="corpo"><div class="col" id="col"></div></div>
</section>
<script>
(function(){
  /*__CONTA_JS__*/
  var CW = __ORIGEM_CW__;
  var ROTULO = {online:'online', parado:'parado', desconectado:'desconectado', 'sem-leitura':'sem leitura'};
  var VALE_MS = 300000;
  var S = null, ABERTA = false, DADOS = null, ERRO = null, CARREGANDO = true, GERACAO = 0, SESSAO_RUIM = null, SEM_SESSAO = false;
  var COL = document.getElementById('col');

  function el(tag, cls, txt){ var e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined && txt !== null) e.textContent = txt; return e; }
  function svg(p, extra){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"' + (extra || '') + '>' + p + '</svg>'; }
  var ICO_WA = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z"/></svg>';
  var ICO_EVO = '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="#1ee8a0"><rect x="3" y="5" width="2.6" height="2.6" rx=".4"/><rect x="6.2" y="2.6" width="2" height="2" rx=".3" opacity=".75"/><rect x="3.4" y="9" width="1.8" height="1.8" rx=".3" opacity=".55"/></g><g stroke="#1ee8a0" stroke-width="1.6" stroke-linecap="round"><path d="M14 14.6 9.4 12.2M14.6 13.4l3.6-6"/></g><g fill="#1ee8a0"><circle cx="14.4" cy="14.6" r="3.4"/><circle cx="18.9" cy="6.3" r="1.9"/><circle cx="8.6" cy="11.8" r="1.7"/></g><rect x="6" y="19.2" width="12" height="1.6" rx=".8" fill="#dcdcdc" opacity=".85"/></svg>';
  var GIRA = svg('<path d="M21 12a9 9 0 1 1-2.6-6.4L21 8"/><path d="M21 3v5h-5"/>');
  var FECHA = svg('<path d="M18 6 6 18M6 6l12 12"/>');
  var SETA = svg('<path d="M7 17 17 7M8 7h9v9"/>', ' class="seta"');
  document.querySelector('[data-atualizar]').innerHTML = GIRA;
  document.querySelector('[data-fechar]').innerHTML = FECHA;

  // ── servidor: só GET, com o login do Chatwoot de quem está usando ──
  function cab(){ var h = {}; if (S) { h['X-CW-Token'] = S.token; h['X-CW-Client'] = S.client; h['X-CW-Uid'] = S.uid; } return h; }
  function pedirSessao(){ try { window.parent.postMessage({ event: 'funil:pede-sessao' }, CW); } catch (e) {} }
  function textoDoErro(status, corpo){
    if (status === 0) return 'Sem resposta do servidor (a conexão caiu ou demorou demais). Tente de novo.';
    if (status === 403) return 'Esta tela é só para a gestão.';
    if (status === 401) return 'Sua sessão venceu. Entre no CRM de novo.';
    return corpo && typeof corpo.error === 'string' ? corpo.error : 'Não consegui carregar os números agora. Tente de novo em instantes.';
  }
  function carregar(){
    if (!S) return;
    var minha = ++GERACAO, botao = document.querySelector('[data-atualizar]');
    CARREGANDO = true; botao.classList.remove('girando'); void botao.offsetWidth; botao.classList.add('girando');
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null, corte = ctl ? setTimeout(function(){ ctl.abort(); }, 30000) : null;
    fetch(comConta('/api/public/funil/numeros'), { method: 'GET', headers: cab(), signal: ctl ? ctl.signal : undefined }).then(function(r){
      return r.json().then(function(j){ return { j: j }; }, function(){ return { j: null }; }).then(function(x){
        if (minha !== GERACAO) return;
        if (!r.ok) { if (r.status === 401) SESSAO_RUIM = S ? S.token : null; ERRO = textoDoErro(r.status, x.j); if (r.status === 403) DADOS = null; return; }
        if (!x.j || !Array.isArray(x.j.unidades)) { ERRO = textoDoErro(502, null); return; }
        DADOS = x.j; ERRO = null;
      });
    }, function(){ if (minha === GERACAO) ERRO = textoDoErro(0, null); }).then(function(){
      if (corte) clearTimeout(corte);
      if (minha !== GERACAO) return;
      CARREGANDO = false; pinta();
    });
  }

  // ── desenho ──
  function linha(n){
    var onde = n.oficial ? 'Kapso' : 'Evolution';
    var href = typeof n.link === 'string' && /^https:\/\//.test(n.link) ? n.link : null;
    var a = el(href ? 'a' : 'div', 'linha ' + n.estado);
    if (href) { a.setAttribute('href', href); a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener'); a.setAttribute('title', 'Abrir no ' + onde); }
    var nome = n.numero || 'Sem número informado';
    a.setAttribute('aria-label', nome + ', ' + n.nomeDaCaixa + ', ' + (ROTULO[n.estado] || n.estado) + ', ' + n.detalhe + (href ? '. Abrir no ' + onde : ''));
    var ic = el('div', 'ic ' + (n.oficial ? 'wa' : 'evo')); ic.innerHTML = n.oficial ? ICO_WA : ICO_EVO;
    var meio = el('div'); meio.appendChild(el('div', 'n', nome)); meio.appendChild(el('div', 'c', n.nomeDaCaixa + ' · ' + onde));
    var st = el('div', 'st'); st.appendChild(el('b', null, ROTULO[n.estado] || n.estado)); st.appendChild(el('span', null, n.detalhe));
    a.appendChild(ic); a.appendChild(meio); a.appendChild(st);
    if (href) { var s = el('span'); s.innerHTML = SETA; a.appendChild(s.firstChild); } else a.appendChild(el('span'));
    return a;
  }
  function temLink(d){ for (var i = 0; i < d.unidades.length; i++) for (var j = 0; j < d.unidades[i].numeros.length; j++) { var l = d.unidades[i].numeros[j].link; if (typeof l === 'string' && /^https:\/\//.test(l)) return true; } return false; }
  function haQuanto(iso){
    var t = Date.parse(iso); if (!isFinite(t)) return 'há pouco';
    var m = Math.max(0, Math.round((Date.now() - t) / 60000));
    return m < 1 ? 'agora' : m === 1 ? 'há 1 min' : m < 60 ? 'há ' + m + ' min' : 'há ' + Math.round(m / 60) + ' h';
  }
  function pinta(){
    while (COL.firstChild) COL.removeChild(COL.firstChild);
    if (DADOS && DADOS.unidades.length) {
      DADOS.unidades.forEach(function(u){
        if (u.nome) COL.appendChild(el('div', 'rot', u.nome));
        var lista = el('div', 'lista');
        u.numeros.forEach(function(n){ lista.appendChild(linha(n)); });
        COL.appendChild(lista);
      });
      var rod = el('p', 'rod'); rod.appendChild(document.createTextNode('Atualizado ')); var ha = el('span', null, haQuanto(DADOS.lidoEm)); ha.setAttribute('data-ha', DADOS.lidoEm); rod.appendChild(ha);
      rod.appendChild(document.createTextNode('.' + (temLink(DADOS) ? ' Clique num número para abrir onde ele está conectado.' : '')));
      COL.appendChild(rod);
      if (ERRO) COL.appendChild(el('p', 'rod', 'Não consegui atualizar agora: ' + ERRO));
      return;
    }
    var lista = el('div', 'lista'), msg;
    if (ERRO) msg = ERRO;
    else if (SEM_SESSAO) msg = 'Abra esta tela pelo menu do CRM.';
    else if (CARREGANDO) msg = 'Carregando…';
    else msg = 'Nenhum número de WhatsApp ligado a esta conta.';
    lista.appendChild(el('div', 'vazio', msg));
    COL.appendChild(lista);
  }

  // ── cliques e teclado ──
  function fechar(){ try { window.parent.postMessage({ event: 'funil:fechar' }, CW); } catch (e) {} }
  document.addEventListener('click', function(ev){
    var g = function(s){ return ev.target.closest ? ev.target.closest(s) : null; };
    if (g('[data-fechar]')) { fechar(); return; }
    if (g('[data-atualizar]')) carregar();
  });
  document.addEventListener('keydown', function(ev){ if (ev.key === 'Escape') fechar(); });

  // ── a sessão (do menu do Chatwoot) ──
  window.addEventListener('message', function(ev){
    if (!origemDoCrm(ev.origin) || ev.source !== window.parent) return;
    var d = ev.data;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { return; } }
    if (!d || d.event !== 'funil-sessao') return;
    var novo = d.sessao && d.sessao.token ? d.sessao : null;
    if (novo && SESSAO_RUIM && novo.token === SESSAO_RUIM) return; // a mesma sessão que a API acabou de recusar
    S = novo;
    if (S && !ABERTA) { ABERTA = true; carregar(); }
  });
  // atualiza sozinha a cada 5 min (só com a tela à vista) e mantém o «Atualizado há …» em dia
  setInterval(function(){ if (S && ABERTA && !document.hidden) carregar(); }, VALE_MS);
  setInterval(function(){ var h = document.querySelector('[data-ha]'); if (h) h.textContent = haQuanto(h.getAttribute('data-ha')); }, 30000);
  pinta();
  pedirSessao(); setTimeout(function(){ if (!S) pedirSessao(); }, 1500);
  setTimeout(function(){ if (!S) { SEM_SESSAO = true; CARREGANDO = false; pinta(); } }, 6000);
})();
</script></body></html>`;

/** A página. `origemChatwoot` = a origem do Chatwoot (só ela fala com a página por postMessage). */
export function paginaDosNumeros(origemChatwoot: string): string {
  return comContaNaPagina(PAGINA.split('__ORIGEM_CW__').join(`origemDoPai(${JSON.stringify(origemChatwoot)})`));
}
