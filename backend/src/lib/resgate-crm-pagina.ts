/**
 * A tela «Resgate de pacientes» do CRM (Chatwoot «Doutor Digital Atende») — a página (iframe do item «Resgate» do menu.js). Vale a lista da UNIDADE da conta (o servidor decide pela conta
 * e pelo login; a página não manda unidade). Lê e grava pelas rotas de `controllers/resgate-crm.controller.ts`.
 *
 * Como é servida e autenticada: igual às telas Números/Relatórios (`/funil/<tela>`). A página em si não traz dado nenhum; a sessão chega do menu do Chatwoot por postMessage
 * (`funil:pede-sessao` → `funil-sessao`, com checagem de origem), a conta vem do `?conta=N` do iframe (só um PEDIDO: o servidor confere) e TODA chamada leva `X-CW-Token/Client/Uid`.
 * «Fechar» pede ao menu para fechar (`funil:fechar`; o menu esconde o «✕» dele nesta tela, marca `semX`).
 *
 * A tela NUNCA manda mensagem nem liga sozinha: o telefone (`tel:`) e o WhatsApp (`wa.me`) são LINKS que a atendente clica. Todo texto que vem do servidor (nome, queixa, última
 * mensagem, observações) entra por textContent, nunca por innerHTML; o que entra por innerHTML é só o desenho dos ícones (texto fixo daqui).
 * O JavaScript não usa crase nem `${`, nem `?.`, `??` ou lookbehind (iPhone antigo derruba o script inteiro): a página é um String.raw e só `__ORIGEM_CW__` e o marcador da conta são trocados.
 */
import { comContaNaPagina } from './conta-no-navegador.js';

const PAGINA = String.raw`<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Resgate de pacientes · Doutor Digital</title>
<style>
*{box-sizing:border-box}[hidden]{display:none!important}
html,body{margin:0;padding:0;min-height:100%}
body{background:#f0f2f5;color:#111b21;font-family:"Inter","InterVariable","Segoe UI",Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%;font-size:14px;line-height:1.4}
h1,h2,p{margin:0}
.topo{height:64px;display:flex;align-items:center;gap:12px;padding:0 20px 0 28px;background:#fff;border-bottom:1px solid #e9edef;position:sticky;top:0;z-index:3}
.topo h1{font-size:19px;font-weight:600;white-space:nowrap}
.topo .un{font-size:13px;color:#667781;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.topo .esp{flex:1}
.topo button{border:0;background:transparent;cursor:pointer;width:40px;height:40px;border-radius:50%;display:grid;place-items:center;color:#54656f;flex:none}
.topo button:hover{background:rgba(11,20,26,.06)}.topo button svg{width:20px;height:20px}
.topo .atualizar.girando svg{animation:ddGira .7s linear}@keyframes ddGira{to{transform:rotate(360deg)}}
:is(button,a,input,select,textarea):focus-visible{outline:2px solid #00a884;outline-offset:2px}
.corpo{max-width:1100px;margin:0 auto;padding:20px 24px 48px}
.sub{color:#54656f;margin:0 0 14px;font-size:13.5px}
.k{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px;margin:0 0 12px}
.k div{border-radius:12px;padding:12px 14px;color:#fff;min-width:0}
.k small{display:block;font-size:12px;opacity:.92}.k b{font-size:26px;line-height:1.2}
.meta{background:#fff;border-radius:12px;padding:12px 14px;margin:0 0 12px;box-shadow:0 1px 2px rgba(11,20,26,.06)}
.bar{height:10px;background:#e9edef;border-radius:99px;overflow:hidden;margin-top:6px}.bar i{display:block;height:100%;background:linear-gradient(90deg,#2e7d32,#66bb6a);border-radius:99px}
.filtros{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:0 0 10px}
.filtros input[type=search]{flex:1;min-width:200px;max-width:380px;padding:9px 12px;border:1px solid #d1d7db;border-radius:10px;font:inherit;background:#fff}
.filtros select{padding:9px 10px;border:1px solid #d1d7db;border-radius:10px;font:inherit;background:#fff;max-width:100%}
.filtros label{display:flex;gap:6px;align-items:center;font-size:13px}
.abas{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 12px}
.abas button{border:1px solid #d1d7db;background:#fff;border-radius:999px;padding:7px 13px;cursor:pointer;font:inherit;font-size:13px;color:#111b21}
.abas button.on{background:#111b21;color:#fff;border-color:#111b21}.abas button i{font-style:normal;opacity:.7;margin-left:4px}
.abas .novo{margin-left:auto;background:#2e7d32;color:#fff;border-color:#2e7d32}
.c{background:#fff;border:1px solid #e3e8ef;border-left:7px solid #999;border-radius:12px;padding:12px 14px;margin:0 0 10px;box-shadow:0 1px 3px rgba(0,0,0,.05)}
.h{display:flex;gap:8px 10px;align-items:center;flex-wrap:wrap}
.n{min-width:30px;height:30px;padding:0 6px;border-radius:15px;color:#fff;display:inline-flex;align-items:center;justify-content:center;font-weight:700;font-size:12.5px;flex:none}
.nm{font-weight:700;font-size:15.5px;overflow-wrap:anywhere}
.tel{font-weight:600;color:#111b21;text-decoration:none;white-space:nowrap}
.wa{font-size:12px;border:1px solid #25d366;color:#128c7e;border-radius:14px;padding:3px 10px;text-decoration:none;white-space:nowrap}
.g{font-size:11.5px;font-weight:700;border-radius:12px;padding:3px 9px;text-transform:uppercase;letter-spacing:.3px}
.st{margin-left:auto;font-size:12px;font-weight:700;border-radius:12px;padding:4px 10px}
.i{margin:8px 0 0;line-height:1.45;overflow-wrap:anywhere}.i span.r{color:#667781}
.wz{background:#e7f7ec;border-left:3px solid #25d366;padding:5px 9px;border-radius:6px;margin-top:5px;display:block}
.ck{display:flex;gap:6px;flex-wrap:wrap;margin:10px 0 0}
.ck span{font-size:12.5px;border-radius:16px;padding:5px 10px;border:1px dashed #b0b8c4;color:#7a8394;background:#fafbfc}
.ck span.ok{border:1px solid #2e7d32;color:#1b5e20;background:#e8f5e9;font-weight:600}
.act{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0 0}
.b{border:0;border-radius:10px;padding:9px 14px;font:inherit;font-size:13px;cursor:pointer;font-weight:600;min-height:38px}
.bc::before{content:"💬 "}
.cvaviso{margin:8px 0 0;font-size:12.5px;line-height:1.35;color:#8D6E00;background:#FFF8E1;border-radius:8px;padding:6px 10px}
.b:disabled{opacity:.6;cursor:wait}.bp{background:#0b2a5b;color:#fff}.bs{background:#eef2f7;color:#111b21}
.f{border-top:1px solid #e3e8ef;margin-top:10px;padding-top:10px;display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px}
.f label{font-size:12.5px;color:#667781;display:flex;flex-direction:column;gap:4px}
.f select,.f input,.f textarea{font:inherit;font-size:14px;padding:8px;border:1px solid #d1d7db;border-radius:8px;color:#111b21;background:#fff;width:100%}
.f textarea{min-height:70px}.f .w{grid-column:1/-1}
.msg{font-size:13px;margin-left:6px}.msg.er{color:#c62828}.msg.ok{color:#2e7d32}
.hist{margin:10px 0 0;font-size:12.5px}.hist div{padding:5px 0;border-top:1px dotted #d5dbe3;overflow-wrap:anywhere}.hist em{color:#667781;font-style:normal}
.vazio{background:#fff;border-radius:12px;padding:28px 20px;color:#667781;text-align:center}
.mais{display:block;margin:6px auto 20px}
.aviso{background:#fff4d6;color:#7a5200;border-radius:10px;padding:10px 12px;margin:0 0 12px;font-size:13.5px}
.rod{padding:6px 2px 0;font-size:12.5px;color:#8696a0}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
@media (max-width:900px){.k{grid-template-columns:repeat(2,minmax(0,1fr))}.k div:last-child{grid-column:1/-1}}
@media (max-width:600px){.topo{padding:0 8px 0 14px;height:56px}.topo h1{font-size:17px}.topo .un{display:none}.corpo{padding:14px 10px 40px}.k b{font-size:22px}.filtros input[type=search]{max-width:none;min-width:0;flex-basis:100%}.filtros select{flex:1}.abas button{padding:6px 11px}.abas .novo{margin-left:0}.st{margin-left:0}.f{grid-template-columns:1fr}.b{flex:1 1 auto}}
</style></head><body>
<header class="topo"><h1>📞 Resgate de pacientes</h1><span class="un" id="un"></span><div class="esp"></div><button type="button" class="atualizar" data-atualizar title="Atualizar" aria-label="Atualizar"></button><button type="button" data-fechar title="Fechar (Esc)" aria-label="Fechar (Esc)"></button></header>
<main class="corpo" id="corpo"><div class="vazio" id="vazio">Carregando…</div></main>
<script>
(function(){
  /*__CONTA_JS__*/
  var CW = __ORIGEM_CW__;
  var PAG = 40;
  var GR = { FALTOU: ['Faltou / desmarcou', '#AD1457', '#FCE4EC'], CONF: ['Confirmar agenda', '#6A1B9A', '#F3E5F5'], A: ['Quente', '#C62828', '#FDECEA'], B: ['Morno', '#E65100', '#FFF3E0'], C: ['Frio', '#1565C0', '#E3F2FD'], NF: ['Avaliou e não fechou', '#2E7D32', '#E8F5E9'] };
  var RES = [['nao_atendeu', 'Liguei - não atendeu'], ['caixa', 'Liguei - caixa postal'], ['atendeu', 'Liguei - atendeu, vai pensar'], ['msg', 'Mandei mensagem escrita'], ['agendou', 'Agendou consulta'], ['confirmou', 'Confirmou presença'], ['retornar', 'Retornar em outra data'], ['sem_interesse', 'Sem interesse'], ['errado', 'Número errado / não é paciente']];
  var RT = {}; RES.forEach(function(r){ RT[r[0]] = r[1]; });
  var MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  var S = null, ABERTA = false, D = null, ERRO = null, CARREGANDO = true, GERACAO = 0, SESSAO_RUIM = null, SEM_SESSAO = false, SALVANDO = false;
  var V = { f: 'todos', q: '', per: 'tudo', tel: false, lim: PAG, abre: {}, novo: false, aviso: '', rasc: {}, rascNovo: null, pendA: {}, pendN: null, avisoInc: '', cv: {} };
  var CORPO = document.getElementById('corpo');
  var topoEl = null, listaEl = null;

  function el(tag, cls, txt){ var e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined && txt !== null) e.textContent = txt; return e; }
  function svg(p){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>'; }
  document.querySelector('[data-atualizar]').innerHTML = svg('<path d="M21 12a9 9 0 1 1-2.6-6.4L21 8"/><path d="M21 3v5h-5"/>');
  document.querySelector('[data-fechar]').innerHTML = svg('<path d="M18 6 6 18M6 6l12 12"/>');

  // ── datas (o «hoje» é o da clínica, vem do servidor) ──
  function soDia(s){ var m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[0] : ''; }
  function somaDias(iso, n){ var m = iso.split('-'); var d = new Date(Date.UTC(+m[0], +m[1] - 1, +m[2] + n)); return d.toISOString().slice(0, 10); }
  function desde(p){ var H = D.hoje; if (p === 'tudo') return '0000'; if (p === 'mes') return H.slice(0, 8) + '01'; return somaDias(H, -(parseInt(p, 10) - 1)); }
  function br(s){ var m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[3] + '/' + m[2] : ''; }
  function dloc(s){ if (!s) return ''; var d = new Date(s); if (isNaN(d.getTime())) return ''; function z(n){ return (n < 10 ? '0' : '') + n; } return z(d.getDate()) + '/' + z(d.getMonth() + 1) + ' ' + z(d.getHours()) + ':' + z(d.getMinutes()); }
  function dig(t){ var n = String(t || '').replace(/\D/g, ''); if (!n) return ''; if (n.indexOf('55') !== 0 || n.length < 12) n = '55' + n; var r = n.slice(4); if (r.length === 8) n = n.slice(0, 4) + '9' + r; return n; }
  function fone(t){ var n = dig(t); if (!n) return ''; n = n.slice(2); return '(' + n.slice(0, 2) + ') ' + n.slice(2, 7) + '-' + n.slice(7); }
  function periodos(){
    var l = [['1', 'Hoje'], ['3', 'Últimos 3 dias'], ['7', 'Últimos 7 dias'], ['10', 'Últimos 10 dias'], ['15', 'Últimos 15 dias'], ['mes', 'Mês inteiro'], ['tudo', 'Tudo']];
    var a = +D.hoje.slice(0, 4), m = +D.hoje.slice(5, 7);
    for (var i = 0; i < 12; i++) { l.push(['m:' + a + '-' + (m < 10 ? '0' : '') + m, 'Consultas de ' + MESES[m - 1] + '/' + a]); m--; if (m < 1) { m = 12; a--; } }
    return l;
  }

  // ── servidor ──
  function cab(){ var h = { 'Content-Type': 'application/json' }; if (S) { h['X-CW-Token'] = S.token; h['X-CW-Client'] = S.client; h['X-CW-Uid'] = S.uid; } return h; }
  function pedirSessao(){ try { window.parent.postMessage({ event: 'funil:pede-sessao' }, CW); } catch (e) {} }
  function textoDoErro(status, corpo){
    if (corpo && typeof corpo.error === 'string' && status !== 404) return corpo.error;
    if (status === 0) return 'Sem resposta do servidor (a conexão caiu ou demorou demais). Tente de novo.';
    if (status === 404) return corpo && corpo.ligado === false ? 'O Resgate ainda não está ligado para esta unidade.' : (corpo && corpo.error) || 'Não encontrei o que você pediu. Recarregue a página.';
    if (status === 401) return 'Sua sessão venceu. Entre no CRM de novo.';
    return 'Não consegui carregar o resgate agora. Tente de novo em instantes.';
  }
  function chamar(metodo, caminho, corpo){
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null, corte = ctl ? setTimeout(function(){ ctl.abort(); }, 45000) : null;
    return fetch(comConta(caminho), { method: metodo, headers: cab(), body: corpo ? JSON.stringify(corpo) : undefined, signal: ctl ? ctl.signal : undefined }).then(function(r){
      return r.json().then(function(j){ return { r: r, j: j }; }, function(){ return { r: r, j: null }; });
    }, function(){ return { r: null, j: null }; }).then(function(x){ if (corte) clearTimeout(corte); return x; });
  }
  function carregar(){
    if (!S) return Promise.resolve();
    var minha = ++GERACAO, botao = document.querySelector('[data-atualizar]');
    CARREGANDO = true; botao.classList.remove('girando'); void botao.offsetWidth; botao.classList.add('girando');
    return chamar('GET', '/api/public/funil/resgate').then(function(x){
      if (minha !== GERACAO) return;
      CARREGANDO = false;
      if (!x.r) { ERRO = textoDoErro(0, null); }
      else if (!x.r.ok) { if (x.r.status === 401) SESSAO_RUIM = S ? S.token : null; ERRO = textoDoErro(x.r.status, x.j); if (x.r.status === 404 || x.r.status === 409) D = null; }
      else if (!x.j || !Array.isArray(x.j.leads)) { ERRO = textoDoErro(502, null); }
      else { D = x.j; ERRO = null; resolvePend(); }
      desenhaTudo();
    });
  }

  // ── contas e filtros (as mesmas regras da tela do Painel) ──
  function noPer(l){
    if (String(V.per).indexOf('m:') === 0) return String(l.dt || '').slice(0, 7) === V.per.slice(2);
    if (l.g === 'CONF') return true;
    return String(l.dt || '') >= desde(V.per);
  }
  function passa(l, f){
    var s = l.s, H = D.hoje;
    if (f === 'todos') return true;
    if (f === 'pend') return s.st === 'pend' || s.st === 'tent' || (s.st === 'ret' && s.ret && s.ret.slice(0, 10) <= H);
    if (f === 'ag') return s.st === 'agendou' || s.st === 'conf';
    if (f === 'ret') return s.st === 'ret';
    return l.g === f;
  }
  function busca(l){
    if (!V.q) return true;
    var q = V.q.toLowerCase(), qd = V.q.replace(/\D/g, ''), txt = (l.n + ' ' + (l.d || '') + ' ' + (l.u || '')).toLowerCase();
    return txt.indexOf(q) >= 0 || (qd.length >= 4 && dig(l.t).indexOf(qd) >= 0);
  }
  function filtra(l){ return noPer(l) && (!V.tel || l.t) && busca(l) && passa(l, V.f); }
  function tagDoEstado(s){
    var M = { pend: ['A fazer', '#C62828', '#FDECEA'], tent: ['Tentando (' + s.lig + '/3)', '#8D6E00', '#FFF8E1'], ret: ['Retornar ' + br(s.ret), '#1565C0', '#E3F2FD'], agendou: ['Agendou ✓', '#1B5E20', '#C8E6C9'], conf: ['Confirmado ✓✓', '#FFFFFF', '#2E7D32'], fim: ['Encerrado', '#546E7A', '#ECEFF1'] }[s.st];
    var e = el('span', 'st', M[0]); e.style.color = M[1]; e.style.background = M[2]; return e;
  }

  // ── desenho ──
  function desenhaTudo(){
    while (CORPO.firstChild) CORPO.removeChild(CORPO.firstChild);
    listaEl = null; topoEl = null;
    document.getElementById('un').textContent = D && D.unidade ? D.unidade : '';
    if (!D) {
      var msg = ERRO ? ERRO : SEM_SESSAO ? 'Abra esta tela pelo menu do CRM.' : CARREGANDO ? 'Carregando…' : 'Nada para mostrar.';
      CORPO.appendChild(el('div', 'vazio', msg));
      return;
    }
    if (ERRO) { var av0 = el('p', 'aviso', 'Não consegui atualizar agora: ' + ERRO + ' (a lista abaixo é a da última vez que carregou)'); av0.setAttribute('role', 'alert'); CORPO.appendChild(av0); }
    CORPO.appendChild(el('p', 'sub', 'Só a lista da sua unidade (' + D.unidade + '). Ligue de cima para baixo: faltaram, confirmar agenda, quentes, mornos, frios. A cada ligação, registre o resultado e escreva o que o paciente disse: fica tudo no histórico do paciente.'));
    var fixo = el('div'); fixo.id = 'fixo'; CORPO.appendChild(fixo);
    desenhaFiltros(fixo);
    topoEl = el('div'); CORPO.appendChild(topoEl);
    listaEl = el('div'); CORPO.appendChild(listaEl);
    desenhaLista();
  }
  function desenhaFiltros(c){
    var f = el('div', 'filtros');
    var lp = el('label', null, 'Período '); var sp = el('select'); sp.setAttribute('data-per', '1');
    periodos().forEach(function(p){ var o = el('option', null, p[1]); o.value = p[0]; if (p[0] === V.per) o.selected = true; sp.appendChild(o); });
    lp.appendChild(sp); f.appendChild(lp);
    var q = el('input'); q.type = 'search'; q.placeholder = 'Buscar nome, telefone ou palavra'; q.value = V.q; q.setAttribute('data-q', '1'); q.setAttribute('aria-label', 'Buscar'); f.appendChild(q);
    var lt = el('label'); var ct = el('input'); ct.type = 'checkbox'; ct.checked = V.tel; ct.setAttribute('data-tel', '1'); lt.appendChild(ct); lt.appendChild(document.createTextNode('Só com telefone')); f.appendChild(lt);
    c.appendChild(f);
  }
  function desenhaLista(){
    var H = D.hoje;
    var P = D.leads.filter(function(l){ return noPer(l) && (!V.tel || l.t); });
    var tot = P.length, trab = P.filter(function(l){ return l.ac.length; }).length;
    var ag = P.filter(function(l){ return l.s.st === 'agendou' || l.s.st === 'conf'; }).length, pend = P.filter(function(l){ return l.s.st === 'pend'; }).length;
    var meta = D.meta && D.meta.meta_dia ? D.meta.meta_dia : 4, agH = D.agendadosHoje || 0, pc = Math.min(100, Math.round(agH * 100 / meta));
    while (topoEl.firstChild) topoEl.removeChild(topoEl.firstChild);
    var k = el('div', 'k');
    [['Pacientes no período', tot, '#0b2a5b'], ['A fazer (ninguém ligou)', pend, '#c62828'], ['Já trabalhados', trab, '#e65100'], ['Retornar hoje', D.retornarHoje || 0, '#1565c0'], ['Agendados / confirmados', ag, '#2e7d32']].forEach(function(x){
      var d = el('div'); d.style.background = x[2]; d.appendChild(el('small', null, x[0])); d.appendChild(el('b', null, String(x[1]))); k.appendChild(d);
    });
    topoEl.appendChild(k);
    var m = el('div', 'meta'); var mb = el('b', null, 'Meta do dia: ' + meta + ' consultas novas'); m.appendChild(mb);
    m.appendChild(document.createTextNode(' · agendadas hoje: ')); m.appendChild(el('b', null, String(agH)));
    if (agH >= meta) m.appendChild(document.createTextNode('  🎉 Meta batida!'));
    var bar = el('div', 'bar'); var bi = el('i'); bi.style.width = pc + '%'; bar.appendChild(bi); m.appendChild(bar); topoEl.appendChild(m);
    var abas = el('div', 'abas');
    [['todos', 'Todos'], ['pend', 'A fazer'], ['FALTOU', 'Faltaram / desmarcaram'], ['CONF', 'Confirmar agenda'], ['A', 'Quentes'], ['NF', 'Não fecharam'], ['B', 'Mornos'], ['C', 'Frios'], ['ret', 'Retornar'], ['ag', 'Agendados']].forEach(function(t){
      var n = P.filter(function(l){ return passa(l, t[0]) && busca(l); }).length;
      var b = el('button', V.f === t[0] ? 'on' : '', t[1]); b.type = 'button'; b.setAttribute('data-f', t[0]); b.appendChild(el('i', null, String(n))); abas.appendChild(b);
    });
    var nv = el('button', 'novo', '+ Novo paciente'); nv.type = 'button'; nv.setAttribute('data-novo', '1'); abas.appendChild(nv);
    topoEl.appendChild(abas);
    if (V.avisoInc) { var ai = el('p', 'aviso', V.avisoInc); ai.setAttribute('role', 'alert'); topoEl.appendChild(ai); }
    if (V.aviso) { var av = el('p', 'msg ok', V.aviso); av.setAttribute('role', 'status'); topoEl.appendChild(av); }
    if (V.novo) topoEl.appendChild(formNovo());
    while (listaEl.firstChild) listaEl.removeChild(listaEl.firstChild);
    var L = D.leads.filter(filtra);
    if (!L.length) listaEl.appendChild(el('div', 'vazio', 'Nenhum paciente neste filtro.'));
    L.slice(0, V.lim).forEach(function(l){ listaEl.appendChild(cartao(l)); });
    if (L.length > V.lim) { var mais = el('button', 'b bs mais', 'Mostrar mais (' + (L.length - V.lim) + ' restantes)'); mais.type = 'button'; mais.setAttribute('data-mais', '1'); listaEl.appendChild(mais); }
    var rod = el('p', 'rod', 'Atualizado às ' + dloc(D.lidoEm).slice(6) + '. Aqui nada é enviado: o telefone e o WhatsApp são links que você clica.'); listaEl.appendChild(rod);
  }
  function cartao(l){
    var g = GR[l.g] || GR.C, s = l.s, w = dig(l.t), kn = /^\d+$/.test(l.k) ? l.k : '';
    var c = el('div', 'c'); c.style.borderLeftColor = g[1]; c.setAttribute('data-k', l.k);
    var h = el('div', 'h');
    var n = el('span', 'n', l.novo ? 'novo' : (l.o > 0 ? String(l.o) : '·')); n.style.background = g[1]; h.appendChild(n);
    h.appendChild(el('span', 'nm', l.n));
    if (w) {
      var a = el('a', 'tel', '📞 ' + fone(l.t)); a.setAttribute('href', 'tel:+' + w); h.appendChild(a);
      var wa = el('a', 'wa', 'WhatsApp'); wa.setAttribute('href', 'https://wa.me/' + w); wa.setAttribute('target', '_blank'); wa.setAttribute('rel', 'noopener'); h.appendChild(wa);
    } else {
      var sem = el('span', 'g', l.g === 'NF' ? 'telefone: buscar no CRM pelo nome' : 'telefone no cadastro antigo' + (kn ? ' · cartão ' + kn : '')); sem.style.color = '#8D6E00'; sem.style.background = '#FFF8E1'; h.appendChild(sem);
    }
    var gt = el('span', 'g', g[0]); gt.style.color = g[1]; gt.style.background = g[2]; h.appendChild(gt);
    h.appendChild(tagDoEstado(s));
    c.appendChild(h);
    var i = el('div', 'i');
    i.appendChild(el('span', 'r', 'Contato: ')); i.appendChild(document.createTextNode(l.q || ''));
    if (l.dt && l.g !== 'CONF') i.appendChild(el('span', 'r', ' · data: ' + br(l.dt)));
    i.appendChild(document.createElement('br'));
    i.appendChild(el('span', 'r', 'O que falou: ')); i.appendChild(document.createTextNode(l.d || ''));
    if (l.u) { var wz = el('span', 'wz'); wz.appendChild(document.createTextNode('💬 ')); wz.appendChild(el('b', null, 'Última mensagem no WhatsApp: ')); wz.appendChild(document.createTextNode(l.u)); i.appendChild(wz); }
    var com = el('span'); com.style.display = 'block'; com.style.marginTop = '4px'; com.appendChild(el('span', 'r', 'Como abordar: ')); com.appendChild(el('b', null, l.a || '')); i.appendChild(com);
    c.appendChild(i);
    var ck = el('div', 'ck');
    [['Liguei' + (s.lig ? ' (' + s.lig + 'x)' : ''), s.lig > 0], ['Atendeu', s.at], ['Mensagem escrita', s.msg], ['Agendou' + (s.ag && s.ag.retorno_em ? ' ' + dloc(s.ag.retorno_em) : ''), !!s.ag], ['Confirmou presença', s.conf]].forEach(function(x){
      ck.appendChild(el('span', x[1] ? 'ok' : '', (x[1] ? '✔ ' : '○ ') + x[0]));
    });
    c.appendChild(ck);
    var act = el('div', 'act');
    var rg = el('button', 'b bp', 'Registrar ligação / resultado'); rg.type = 'button'; rg.setAttribute('data-reg', l.k); act.appendChild(rg);
    // «Abrir conversa» (21/12): leva à conversa do paciente no CRM (a mais recente, aberta primeiro); sem conversa vira «Começar conversa» (abre a ficha dele); sem cadastro no CRM, só o aviso. A busca é do menu (pelo telefone)
    var cv = V.cv[l.k];
    if (w && !(cv && cv.estado === 'sem' && !cv.contato)) {
      var ab = el('button', 'b bs bc', cv && cv.estado === 'procurando' ? 'Procurando…' : cv && cv.estado === 'sem' ? 'Começar conversa' : 'Abrir conversa'); ab.type = 'button'; ab.setAttribute('data-abrir', l.k); if (cv && cv.estado === 'procurando') ab.disabled = true; act.appendChild(ab);
    }
    if (l.ac.length) { var hs = el('button', 'b bs', 'Histórico (' + l.ac.length + ')'); hs.type = 'button'; hs.setAttribute('data-his', l.k); act.appendChild(hs); }
    c.appendChild(act);
    if (cv && (cv.estado === 'sem' || cv.estado === 'erro')) c.appendChild(el('p', 'cvaviso', cv.estado === 'erro' ? 'Não consegui procurar a conversa agora. Tente de novo.' : cv.contato ? 'Não achei conversa que você possa abrir. «Começar conversa» abre a ficha dele.' : 'Este paciente ainda não está no CRM. Use o WhatsApp do cartão.'));
    if (V.abre[l.k] === 'form') c.appendChild(formAcao(l));
    if (V.abre[l.k] === 'hist') {
      var hi = el('div', 'hist');
      l.ac.slice().reverse().forEach(function(a){
        var d = el('div'); d.appendChild(el('b', null, RT[a.resultado] || a.resultado));
        if (a.retorno_em) d.appendChild(document.createTextNode(' · consulta ' + dloc(a.retorno_em)));
        if (a.proximo_contato) d.appendChild(document.createTextNode(' · retornar ' + br(a.proximo_contato)));
        d.appendChild(el('em', null, ' — ' + (a.autor || '') + ', ' + dloc(a.criado_em)));
        if (a.observacao) { d.appendChild(document.createElement('br')); d.appendChild(document.createTextNode(a.observacao)); }
        hi.appendChild(d);
      });
      c.appendChild(hi);
    }
    return c;
  }
  function campo(rot, ctl, larga){ var l = el('label', larga ? 'w' : '', rot); l.appendChild(ctl); return l; }
  function formAcao(l){
    var f = el('div', 'f'); f.setAttribute('data-form', l.k);
    var sel = el('select'); sel.className = 'f_res'; RES.forEach(function(r){ var o = el('option', null, r[1]); o.value = r[0]; sel.appendChild(o); });
    f.appendChild(campo('O que aconteceu?', sel));
    var ag = el('input'); ag.type = 'datetime-local'; ag.className = 'f_ag'; var la = campo('Dia e hora da consulta', ag); la.className = 'f_agbox'; la.style.display = 'none'; f.appendChild(la);
    var rt = el('input'); rt.type = 'date'; rt.className = 'f_ret'; var lr = campo('Retornar no dia', rt); lr.className = 'f_retbox'; lr.style.display = 'none'; f.appendChild(lr);
    var ob = el('textarea'); ob.className = 'f_obs'; ob.maxLength = 2000; ob.placeholder = 'Ex.: atendeu, a dor piorou, agendou quarta 9h, vai trazer a ressonância'; f.appendChild(campo('Observações (o que o paciente disse, o que você combinou)', ob, true));
    var r = el('div', 'w'); var sv = el('button', 'b bp', 'Salvar'); sv.type = 'button'; sv.setAttribute('data-salva', l.k); r.appendChild(sv);
    r.appendChild(document.createTextNode(' ')); var cn = el('button', 'b bs', 'Cancelar'); cn.type = 'button'; cn.setAttribute('data-cancela', l.k); r.appendChild(cn);
    var m = el('span', 'msg'); m.setAttribute('role', 'status'); r.appendChild(m); f.appendChild(r);
    // o que a atendente já digitou (rascunho) volta ao redesenhar a tela: Atualizar, filtrar e «Conferir» nunca apagam o texto
    var d = V.rasc[l.k];
    if (d) { sel.value = d.res || sel.value; ag.value = d.ag || ''; rt.value = d.ret || ''; ob.value = d.obs || ''; la.style.display = sel.value === 'agendou' ? '' : 'none'; lr.style.display = (sel.value === 'retornar' || sel.value === 'atendeu') ? '' : 'none'; }
    return f;
  }
  function formNovo(){
    var c = el('div', 'c'); c.style.borderLeftColor = '#2e7d32'; c.appendChild(el('b', null, 'Novo paciente'));
    var f = el('div', 'f'); f.setAttribute('data-formnovo', '1');
    var n = el('input'); n.className = 'n_n'; n.maxLength = 120; f.appendChild(campo('Nome', n));
    var t = el('input'); t.className = 'n_t'; t.type = 'tel'; t.maxLength = 30; t.placeholder = 'DDD e número'; f.appendChild(campo('Telefone (com DDD)', t));
    var g = el('select'); g.className = 'n_g'; [['A', 'Quente'], ['B', 'Morno'], ['C', 'Frio']].forEach(function(x){ var o = el('option', null, x[1]); o.value = x[0]; if (x[0] === 'C') o.selected = true; g.appendChild(o); }); f.appendChild(campo('Temperatura', g));
    var d = el('textarea'); d.className = 'n_d'; d.maxLength = 2000; f.appendChild(campo('O que o paciente falou', d, true));
    var r = el('div', 'w'); var sv = el('button', 'b bp', 'Salvar paciente'); sv.type = 'button'; sv.setAttribute('data-nsalva', '1'); r.appendChild(sv);
    r.appendChild(document.createTextNode(' ')); var cn = el('button', 'b bs', 'Cancelar'); cn.type = 'button'; cn.setAttribute('data-ncancela', '1'); r.appendChild(cn);
    var m = el('span', 'msg'); m.setAttribute('role', 'status'); r.appendChild(m); f.appendChild(r); c.appendChild(f);
    var dn = V.rascNovo;
    if (dn) { n.value = dn.n || ''; t.value = dn.t || ''; g.value = dn.g || 'C'; d.value = dn.d || ''; }
    return c;
  }

  // ── gravar (um clique = um pedido; o botão fica travado até a resposta; o servidor ainda confere duplicata) ──
  function falha(m, txt){ m.className = 'msg er'; m.textContent = txt; }
  // ── «não sei se salvou»: lembra o que foi mandado e, na próxima lista, confere se o registro apareceu (mesma ação do mesmo autor / mesmo lead novo) ──
  /*RESOLVE_INI*/
  var AVISO_INCERTO = 'Não sei se o último registro foi salvo. Confira na lista abaixo antes de registrar de novo.';
  function limpo(s){ return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
  function mesmaAcao(a, p){
    if (a.resultado !== p.res || limpo(a.autor) !== limpo(D.eu) || limpo(a.observacao) !== limpo(p.obs)) return false;
    if (String(a.proximo_contato || '').slice(0, 10) !== String(p.ret || '').slice(0, 10)) return false;
    var x = a.retorno_em ? Date.parse(a.retorno_em) : null, y = p.ag ? Date.parse(p.ag) : null;
    if (x !== y) return false;
    return Date.parse(a.criado_em) >= p.t - 120000;
  }
  function resolvePend(){
    if (!D) return;
    var achou = false, aindaPend = false, k;
    for (k in V.pendA) {
      var p = V.pendA[k], l = null, i;
      for (i = 0; i < D.leads.length; i++) if (D.leads[i].k === k) { l = D.leads[i]; break; }
      if (l && l.ac.some(function(a){ return mesmaAcao(a, p); })) { delete V.pendA[k]; V.abre[k] = null; delete V.rasc[k]; achou = true; } else aindaPend = true;
    }
    if (V.pendN) {
      var n = V.pendN, dig10 = String(n.tel || '').replace(/\D/g, '');
      var ok = D.leads.some(function(l){ return l.novo && limpo(l.n) === limpo(n.nome) && String(l.t || '') === dig10 && limpo(l.d) === limpo(n.d || '(sem descrição)') && l.g === n.g; });
      if (ok) { V.pendN = null; V.novo = false; V.rascNovo = null; achou = true; } else aindaPend = true;
    }
    if (achou) V.aviso = 'Esse registro já estava salvo.';
    V.avisoInc = aindaPend ? AVISO_INCERTO : '';
  }
  /*RESOLVE_FIM*/
  function enviar(caminho, corpo, bt, m, depois, pend){
    if (SALVANDO) return;
    SALVANDO = true; bt.disabled = true; m.className = 'msg'; m.textContent = 'Salvando…';
    chamar('POST', caminho, corpo).then(function(x){
      SALVANDO = false;
      if (x.r && x.r.ok) { depois(x.j && x.j.jaGravado); return; }
      bt.disabled = false;
      if (x.r && x.r.status === 401) SESSAO_RUIM = S ? S.token : null;
      var inc = x.j && x.j.incerto;
      falha(m, !x.r ? 'Não sei se salvou (a conexão caiu). Atualize a lista e confira antes de registrar de novo.' : inc ? textoDoErro(x.r.status, x.j) : 'Não salvou: ' + textoDoErro(x.r.status, x.j));
      // não sei se salvou: o botão deixa de ser «Salvar» (repetir pode gravar em dobro) e passa a só atualizar a lista, para a atendente conferir
      if (inc || !x.r) { if (pend) { pend.t = Date.now(); if (pend.k) V.pendA[pend.k] = pend; else V.pendN = pend; V.avisoInc = AVISO_INCERTO; } bt.textContent = 'Conferir na lista'; bt.removeAttribute('data-salva'); bt.removeAttribute('data-nsalva'); bt.setAttribute('data-atualizar', '1'); }
    });
  }
  // guarda o rascunho do formulário aberto (por lead) a cada tecla ou escolha
  function guardaRascunho(t){
    if (!t || !t.classList) return;
    var f = t.closest ? t.closest('.f') : null; if (!f) return;
    var k = f.getAttribute('data-form');
    if (k) { var q = function(c){ var e = f.querySelector(c); return e ? e.value : ''; }; V.rasc[k] = { res: q('.f_res'), ag: q('.f_ag'), ret: q('.f_ret'), obs: q('.f_obs') }; return; }
    if (f.hasAttribute('data-formnovo')) { var u = function(c){ var e = f.querySelector(c); return e ? e.value : ''; }; V.rascNovo = { n: u('.n_n'), t: u('.n_t'), g: u('.n_g'), d: u('.n_d') }; }
  }
  document.addEventListener('input', function(ev){
    guardaRascunho(ev.target);
    if (ev.target && ev.target.getAttribute && ev.target.getAttribute('data-q')) { V.q = ev.target.value; V.lim = PAG; clearTimeout(V.tq); V.tq = setTimeout(function(){ if (D) desenhaLista(); }, 250); }
  });
  document.addEventListener('change', function(ev){
    var t = ev.target; if (!t || !t.getAttribute) return;
    guardaRascunho(t);
    if (t.getAttribute('data-per')) { V.per = t.value; V.lim = PAG; if (D) desenhaLista(); return; }
    if (t.getAttribute('data-tel')) { V.tel = t.checked; V.lim = PAG; if (D) desenhaLista(); return; }
    if (t.classList.contains('f_res')) {
      var f = t.closest('.f');
      f.querySelector('.f_agbox').style.display = t.value === 'agendou' ? '' : 'none';
      f.querySelector('.f_retbox').style.display = (t.value === 'retornar' || t.value === 'atendeu') ? '' : 'none';
    }
  });
  function fechar(){ try { window.parent.postMessage({ event: 'funil:fechar' }, CW); } catch (e) {} }
  document.addEventListener('click', function(ev){
    var bt = ev.target.closest ? ev.target.closest('button') : null;
    if (!bt || bt.disabled) return;
    if (bt.hasAttribute('data-fechar')) { fechar(); return; }
    if (bt.hasAttribute('data-atualizar')) { carregar(); return; }
    if (!D) return;
    var k;
    if (bt.getAttribute('data-f')) { V.f = bt.getAttribute('data-f'); V.lim = PAG; desenhaLista(); return; }
    if (bt.hasAttribute('data-mais')) { V.lim += PAG; desenhaLista(); return; }
    if (bt.hasAttribute('data-novo')) { V.novo = !V.novo; V.aviso = ''; desenhaLista(); var ni = document.querySelector('.n_n'); if (ni) ni.focus(); return; }
    if (bt.hasAttribute('data-ncancela')) { V.novo = false; V.rascNovo = null; V.pendN = null; resolvePend(); desenhaLista(); return; }
    k = bt.getAttribute('data-reg'); if (k) { V.abre[k] = V.abre[k] === 'form' ? null : 'form'; V.aviso = ''; desenhaLista(); return; }
    k = bt.getAttribute('data-abrir');
    if (k) {
      var lead = null; for (var li = 0; li < D.leads.length; li++) if (D.leads[li].k === k) lead = D.leads[li];
      var cvk = V.cv[k];
      if (cvk && cvk.estado === 'sem' && cvk.contato) { try { window.parent.postMessage({ event: 'funil:abrir-contato', id: cvk.contato }, CW); } catch (e) {} return; }
      if (!lead) return;
      V.cv[k] = { estado: 'procurando' }; desenhaLista();
      try { window.parent.postMessage({ event: 'funil:acha-conversa', k: k, tel: lead.t }, CW); } catch (e) { V.cv[k] = { estado: 'erro' }; desenhaLista(); }
      setTimeout(function(){ if (V.cv[k] && V.cv[k].estado === 'procurando') { V.cv[k] = { estado: 'erro' }; if (D) desenhaLista(); } }, 20000);
      return;
    }
    k = bt.getAttribute('data-his'); if (k) { V.abre[k] = V.abre[k] === 'hist' ? null : 'hist'; desenhaLista(); return; }
    k = bt.getAttribute('data-cancela'); if (k) { V.abre[k] = null; delete V.rasc[k]; delete V.pendA[k]; resolvePend(); desenhaLista(); return; }
    if (bt.hasAttribute('data-nsalva')) {
      var fn = bt.closest('.f'), mn = fn.querySelector('.msg'), nome = fn.querySelector('.n_n').value.trim();
      if (!nome) { falha(mn, 'Escreva o nome.'); return; }
      enviar('/api/public/funil/resgate/lead', { nome: nome, telefone: fn.querySelector('.n_t').value.trim(), g: fn.querySelector('.n_g').value, descricao: fn.querySelector('.n_d').value.trim() }, bt, mn, function(ja){
        V.novo = false; V.rascNovo = null; V.pendN = null; V.f = 'todos'; V.aviso = ja ? 'Esse paciente já estava registrado.' : 'Paciente salvo.'; carregar();
      }, { nome: nome, tel: fn.querySelector('.n_t').value.trim(), g: fn.querySelector('.n_g').value, d: fn.querySelector('.n_d').value.trim() });
      return;
    }
    k = bt.getAttribute('data-salva');
    if (k) {
      var f = bt.closest('.f'), m = f.querySelector('.msg'), res = f.querySelector('.f_res').value, ag = f.querySelector('.f_ag').value, rt = f.querySelector('.f_ret').value, obs = f.querySelector('.f_obs').value.trim();
      if (res === 'agendou' && !ag) { falha(m, 'Coloque o dia e a hora da consulta.'); return; }
      if (res === 'retornar' && !rt) { falha(m, 'Coloque o dia do retorno.'); return; }
      var agD = ag ? new Date(ag) : null;
      if (agD && isNaN(agD.getTime())) { falha(m, 'Data da consulta inválida.'); return; }
      enviar('/api/public/funil/resgate/acao', { k: k, resultado: res, observacao: obs, agendaEm: agD ? agD.toISOString() : null, retornoEm: rt || null }, bt, m, function(ja){
        V.abre[k] = null; delete V.rasc[k]; delete V.pendA[k]; V.aviso = ja ? 'Esse registro já estava salvo.' : 'Registro salvo.'; carregar();
      }, { k: k, res: res, obs: obs, ag: agD ? agD.toISOString() : null, ret: rt || '' });
    }
  });
  document.addEventListener('keydown', function(ev){ if (ev.key === 'Escape') fechar(); });

  // ── a sessão (do menu do Chatwoot) ──
  window.addEventListener('message', function(ev){
    if (!origemDoCrm(ev.origin) || ev.source !== window.parent) return;
    var d = ev.data;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { return; } }
    // a resposta do «Abrir conversa»: o menu só responde quando NÃO achou conversa (quando acha, ele mesmo abre); contato = o cadastro do paciente no CRM, se houver
    if (d && d.event === 'funil-conversa' && typeof d.k === 'string') {
      var ct = Number(d.contato) > 0 ? Number(d.contato) : null;
      if (V.cv[d.k]) { V.cv[d.k] = d.erro ? { estado: 'erro' } : { estado: 'sem', contato: ct }; if (D) desenhaLista(); }
      return;
    }
    if (!d || d.event !== 'funil-sessao') return;
    var novo = d.sessao && d.sessao.token ? d.sessao : null;
    if (novo && SESSAO_RUIM && novo.token === SESSAO_RUIM) return;
    S = novo;
    if (S && !ABERTA) { ABERTA = true; carregar(); }
  });
  // atualiza sozinha a cada 5 min, só com a tela à vista e sem formulário aberto (não derruba o que a menina está escrevendo)
  setInterval(function(){
    if (!S || !ABERTA || document.hidden || SALVANDO || V.novo) return;
    for (var k in V.abre) if (V.abre[k] === 'form') return;
    carregar();
  }, 300000);
  desenhaTudo();
  pedirSessao(); setTimeout(function(){ if (!S) pedirSessao(); }, 1500);
  setTimeout(function(){ if (!S) { SEM_SESSAO = true; CARREGANDO = false; desenhaTudo(); } }, 6000);
})();
</script></body></html>`;

/** A página. `origemChatwoot` = a origem do Chatwoot (só ela fala com a página por postMessage). */
export function paginaDoResgate(origemChatwoot: string): string {
  return comContaNaPagina(PAGINA.split('__ORIGEM_CW__').join(`origemDoPai(${JSON.stringify(origemChatwoot)})`));
}
