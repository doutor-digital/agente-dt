/**
 * A tela «Relatórios» do CRM (Chatwoot «Doutor Digital Atende») — a página (iframe do item «Relatórios» do menu.js). SÓ para a administradora da conta
 * (e só nas contas de `CHATWOOT_RELATORIOS_CONTAS`): o item nem aparece para a atendente e a API (`GET /api/public/relatorios/leads`) recusa com 403.
 *
 * Como é servida e autenticada: igual às telas Métricas/Robôs/Disparos (`/funil/<tela>`). A página em si não traz dado nenhum (é só a moldura); a sessão
 * chega do menu do Chatwoot por postMessage (`funil:pede-sessao` → `funil-sessao`, com checagem de origem), a conta vem do `?conta=N` do iframe (só um
 * PEDIDO: o servidor confere) e TODA chamada leva `X-CW-Token/Client/Uid`. Clicar numa linha abre a conversa pelo menu (`funil:abrir-conversa`); «Fechar»
 * pede ao menu para fechar (`funil:fechar`) — o menu esconde o «✕» dele nesta tela (marca `semX`), porque o botão é o desta página.
 *
 * VISUAL: a versão «Painel» aprovada pelo João em 08/12/2026 (prévia v9): faixa azul/amarela no topo, logo da Doutor Digital, 4 cartões (Leads novos em azul
 * cheio, Agendaram, Compareceram, Fecharam), «Leads por dia» com a média, «De onde vieram» (anúncio × orgânico) e a lista dos leads (8 linhas e «Ver todos»).
 * Períodos: Hoje, Ontem, 7 dias, Este mês, Mês passado e Personalizado (de/até). Canal, Origem, Etapa, Atendente e Tipo ficam atrás do botão «Filtros».
 *
 * DADOS: a API devolve as linhas do período pedido. A tela pede duas faixas: o período (mais os 14 dias do gráfico, quando é um dia só) e, à parte, o período
 * anterior — só para a comparação do 1º cartão, e SÓ se ele não começa antes da 1ª conversa da conta (comparar com o que não existia engana).
 * «Leads novos» conta só quem nunca conversou antes; os RETORNOS (já conversaram antes ou vieram do Kommo) ficam fora, no título do 1º cartão e no filtro «Tipo».
 *
 * O dia de «hoje» é o de Belém, pelo `Intl` do navegador na 1ª chamada e pelo que o servidor responde nas seguintes (o fuso do computador não manda).
 * Todo texto que vem do servidor entra por textContent (nunca innerHTML); o que entra por innerHTML é só o desenho dos ícones (texto fixo daqui).
 * O JavaScript não usa crase nem `${`, nem `?.`, `??` ou lookbehind (iPhone antigo derruba o script inteiro): a página é um String.raw e só
 * `__ORIGEM_CW__` e `__LOGO_DD__` (e o marcador da conta) são trocados.
 */
import { comContaNaPagina } from './conta-no-navegador.js';

const PAGINA = String.raw`<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Relatórios · Doutor Digital</title>
<style>
*{box-sizing:border-box}[hidden]{display:none!important}
html,body{margin:0;padding:0}
body{background:#f3f6fa;color:#14202b;font-family:'Segoe UI','Helvetica Neue',Helvetica,Arial,sans-serif;font-size:14px;line-height:1.4;-webkit-text-size-adjust:100%}
button,input,select{font-family:inherit}
:focus-visible{outline:2px solid #0080f0;outline-offset:2px}
#dd-rel{min-height:100vh}
#dd-rel .top{position:sticky;top:0;z-index:3;background:rgba(255,255,255,.97);backdrop-filter:blur(6px);padding:14px 28px 12px;border-bottom:1px solid #e3e9f0;box-shadow:0 1px 3px rgba(16,42,67,.04)}
#dd-rel .top:before{content:"";position:absolute;left:0;right:0;top:0;height:3px;background:linear-gradient(90deg,#0080f0 0,#0080f0 62%,#f0b000 62%,#f0b000 100%)}
#dd-rel .l1{display:flex;align-items:center;gap:12px;margin-bottom:12px;min-width:0}
#dd-rel .logo{width:34px;height:34px;border-radius:9px;flex:0 0 34px;display:block}
#dd-rel .tt{display:flex;flex-direction:column;min-width:0}
#dd-rel h1{font-size:20px;font-weight:700;margin:0;line-height:24px;color:#0b2540;letter-spacing:-.2px}
#dd-rel .sub{font-size:13px;color:#5b6b7a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#dd-rel .sub b{color:#0068c9;font-weight:600}
#dd-rel .x{margin-left:auto;font-size:13px;color:#4a5a6a;cursor:pointer;background:#fff;border:1px solid #dde5ee;border-radius:18px;padding:6px 14px;white-space:nowrap;flex:0 0 auto}
#dd-rel .x:hover{border-color:#0080f0;color:#0068c9}
#dd-rel .chips{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
#dd-rel .chip{display:inline-flex;align-items:center;gap:6px;white-space:nowrap;border:1px solid #dde5ee;border-radius:18px;padding:6px 14px;font-size:14px;background:#fff;color:#4a5a6a;cursor:pointer;line-height:20px}
#dd-rel .chip:hover{border-color:#9ccbfa}
#dd-rel .chip.on{background:#e8f3fe;border-color:#9ccbfa;color:#0068c9;font-weight:600}
#dd-rel .chip svg{width:15px;height:15px;flex:0 0 15px}
#dd-rel select{width:auto;max-width:240px;height:34px;margin:0;padding:0 32px 0 13px;border:1px solid #dde5ee;border-radius:18px;font-size:14px;line-height:32px;background-color:#fff;color:#14202b;cursor:pointer;-webkit-appearance:none;appearance:none;background-image:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%235b6b7a' stroke-width='2.4' stroke-linecap='round'><path d='m6 9 6 6 6-6'/></svg>");background-repeat:no-repeat;background-position:right 12px center;background-size:12px 12px}
#dd-rel select:hover{border-color:#9ccbfa}
#dd-rel select.on{background-color:#e8f3fe;border-color:#9ccbfa;color:#0068c9;font-weight:600}
#dd-rel .esp{flex:1}
#dd-rel .fb{display:inline-flex;align-items:center;gap:6px;border:1px solid #dde5ee;border-radius:18px;padding:6px 14px;font-size:14px;background:#fff;color:#4a5a6a;cursor:pointer;line-height:20px;white-space:nowrap}
#dd-rel .fb.on{border-color:#9ccbfa;color:#0068c9;font-weight:600}
#dd-rel .fb em{font-style:normal;background:#0080f0;color:#fff;border-radius:9px;padding:0 7px;font-size:12px;line-height:18px}
#dd-rel .fa{border:0;border-radius:18px;padding:7px 12px;font-size:13px;background:#e8f3fe;color:#0068c9;cursor:pointer;white-space:nowrap}
#dd-rel .fa b{font-weight:600}
#dd-rel .fl{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:10px;padding-top:10px;border-top:1px dashed #e3e9f0}
#dd-rel .lk{border:0;background:none;color:#0068c9;font-size:13px;font-weight:600;cursor:pointer;padding:6px 8px}
#dd-rel .per{display:inline-flex;align-items:center;gap:8px;background:#e8f3fe;border:1px solid #9ccbfa;border-radius:18px;padding:3px 6px 3px 12px;font-size:13px;color:#0068c9;font-weight:600}
#dd-rel .per label{display:inline-flex;align-items:center;gap:6px;margin:0;font-size:13px;color:#0068c9;font-weight:600}
#dd-rel .per input{width:auto;height:28px;margin:0;padding:0 8px;border:1px solid #cfe3f8;border-radius:14px;background:#fff;font-size:13px;color:#14202b}
#dd-rel .corpo{padding:18px 28px 40px;display:grid;gap:16px}
#dd-rel .card{background:#fff;border-radius:16px;border:1px solid #e6ecf2;box-shadow:0 1px 2px rgba(16,42,67,.04);padding:16px 18px;min-width:0}
#dd-rel h2{font-size:14.5px;font-weight:650;margin:0 0 12px;color:#0b2540;display:flex;align-items:baseline;gap:8px}
#dd-rel h2 .dir{margin-left:auto;font-size:12.5px;font-weight:500;color:#5b6b7a;display:inline-flex;align-items:center;gap:6px}
#dd-rel .mut{color:#8494a3;font-weight:400}
#dd-rel .dl{display:block;font-size:12px;color:#8494a3;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#dd-rel .dl.up{color:#13a36e}#dd-rel .dl.dn{color:#e5484d}
#dd-rel table{width:100%;border-collapse:collapse;font-size:13.5px}
#dd-rel th{text-align:left;font-weight:600;color:#5b6b7a;font-size:12px;text-transform:uppercase;letter-spacing:.4px;padding:8px 10px;border-bottom:1px solid #e6ecf2;background:#f8fafc}
#dd-rel td{padding:10px;border-bottom:1px solid #f0f3f7;color:#3a4a5a;white-space:nowrap}
#dd-rel td.nm{color:#14202b;font-weight:500;white-space:normal}
#dd-rel tr.l{cursor:pointer}#dd-rel tr.l:hover td{background:#f3f8fe}
#dd-rel .ret{display:inline-block;margin-left:8px;padding:0 7px;border-radius:9px;background:#fff5d6;color:#8a6400;font-size:11px;font-weight:600;line-height:17px;vertical-align:1px}
#dd-rel .pil{display:inline-flex;align-items:center;gap:6px;font-size:12.5px}
#dd-rel .pil i{width:8px;height:8px;border-radius:50%;display:inline-block}
#dd-rel .vazio{color:#8494a3;font-size:13.5px;padding:18px 0;text-align:center}
#dd-rel .aviso{padding:14px 16px;border-radius:12px;background:#fff5d6;color:#6b4e00;font-size:13.5px}
#dd-rel .aviso.erro{background:#fde7ec;color:#8f1d35}
#dd-rel .mais{display:block;margin:12px auto 0;border:0;background:none;color:#0068c9;font-size:13.5px;font-weight:600;cursor:pointer;padding:6px 12px;border-radius:16px}
#dd-rel .mais:hover{background:#e8f3fe}
#dd-rel .kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}
@media (max-width:760px){#dd-rel .kpis{grid-template-columns:repeat(2,minmax(0,1fr))}#dd-rel .top{padding:14px 14px 12px}#dd-rel .corpo{padding:14px 14px 32px}}
#dd-rel .kp{display:flex;gap:14px;align-items:flex-start}
#dd-rel .kp>div:last-child{min-width:0;flex:1}
#dd-rel .kp.pri{background:linear-gradient(135deg,#0062b8,#0080f0 70%,#1a98ff);border-color:transparent;color:#fff;box-shadow:0 6px 18px rgba(0,128,240,.28)}
#dd-rel .kp.pri span,#dd-rel .kp.pri small{color:rgba(255,255,255,.88)!important}
#dd-rel .kp.pri .dl{color:#fff!important;opacity:.95}
/* janela estreita (~975px): a comparação quebra em 2 linhas em vez de ficar cortada com «…» */
#dd-rel .kp .dl{white-space:normal;overflow:visible;text-overflow:clip;line-height:16px}
#dd-rel .kp.pri .ic{background:rgba(255,255,255,.18)!important;color:#fff!important}
#dd-rel .ic{width:42px;height:42px;border-radius:12px;display:grid;place-items:center;flex:0 0 42px}
#dd-rel .kp span{font-size:13px;color:#5b6b7a;font-weight:500}
#dd-rel .kp b{display:block;font-size:32px;line-height:38px;font-weight:700;letter-spacing:-.6px;margin:2px 0}
#dd-rel .kp small{display:block;font-size:12.5px;color:#0068c9;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#dd-rel .g2{display:grid;grid-template-columns:minmax(0,2.2fr) minmax(0,1fr);gap:14px}
@media (max-width:1100px){#dd-rel .g2{grid-template-columns:minmax(0,1fr)}}
#dd-rel .og{display:grid;grid-template-columns:1fr auto;align-items:end;gap:4px 10px;margin:6px 0 18px}
#dd-rel .og b{font-size:26px;font-weight:700;color:#0b2540;margin-right:8px}
#dd-rel .og span{font-size:14px;color:#3a4a5a}
#dd-rel .og em{font-style:normal;font-weight:600;color:#5b6b7a;font-size:13px}
#dd-rel .og .b{grid-column:1/-1;height:8px;border-radius:4px;background:#eef3f8;overflow:hidden}
#dd-rel .og .b i{display:block;height:100%;border-radius:4px}
#dd-rel .grafico{display:flex;align-items:flex-end;gap:6px;height:190px;position:relative;padding-top:22px}
#dd-rel .grafico .c{flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;gap:4px}
#dd-rel .grafico .c i{width:100%;max-width:34px;border-radius:7px 7px 3px 3px;background:#d4e8fc;min-height:3px;font-style:normal;transition:filter .12s}
#dd-rel .grafico .c.n i{background:linear-gradient(180deg,#36a3ff,#0080f0)}
#dd-rel .grafico .c:hover i{filter:brightness(.93)}
#dd-rel .grafico .c.h span{color:#8a6400;font-weight:700}
#dd-rel .grafico .c em{font-size:11.5px;font-weight:600;font-style:normal;color:#3a4a5a;line-height:14px}
#dd-rel .grafico .c span{font-size:10.5px;color:#8494a3;white-space:nowrap;height:14px;overflow:visible}
#dd-rel .media{position:absolute;left:0;right:0;border-top:2px dashed #f0b000;opacity:.9;pointer-events:none;z-index:1}
#dd-rel .tr{display:inline-block;width:16px;border-top:2px dashed #f0b000}
</style></head><body>
<div id="dd-rel"></div>
<script>
(function(){
  /*__CONTA_JS__*/
  var CW = __ORIGEM_CW__;
  var LOGO = "__LOGO_DD__";
  var COR = {'Novo lead':'#5ab0ff','Sofia qualifica':'#7c5cff','Esperando humano':'#f0b000','Frio':'#9aa5ad','Agendado':'#0080f0','Confirmado':'#0062b8','Compareceu':'#13a36e','Pós-consulta':'#0d8a5c','Fechou':'#0a6b47','Perdido':'#e5484d','Sem etapa':'#c4cbd0'};
  var AG = {'Agendado':1,'Confirmado':1,'Compareceu':1,'Pós-consulta':1,'Fechou':1}, CO = {'Compareceu':1,'Pós-consulta':1,'Fechou':1};
  var PERIODOS = ['Hoje','Ontem','7 dias','Este mês','Mês passado','Personalizado'];
  var ROT = {c:'Canal', o:'Origem', e:'Etapa', a:'Atendente', t:'Tipo'};
  var TODO = {c:'Todos', o:'Todas', e:'Todas', a:'Todos', t:'Novos'};
  var TIPOS = [['Novos','Tipo: só novos'], ['Retornos','Tipo: só retornos'], ['Todos','Tipo: novos e retornos']];
  var TIPO_PILULA = {Retornos:'Só retornos', Todos:'Novos e retornos'};
  var MAX_DIAS = 400, MAX_LINHAS_NA_TELA = 1000, MOSTRA = 8;
  var S = null, ABERTA = false, SESSAO_RUIM = null, GERACAO = 0, SEM_SESSAO = false, UNIDADE = '', LISTA = [];
  var st = {p:'Ontem', de:null, ate:null, c:'Todos', o:'Todas', e:'Todas', a:'Todos', t:'Novos', fo:false, tudo:false};
  var D = {a:null, b:null, erro:null, carregando:true};
  var R = document.getElementById('dd-rel');

  // ── datas (sempre texto AAAA-MM-DD; nada de fuso do computador) ──
  function hojeLocal(){
    try { var p = new Intl.DateTimeFormat('en-CA', {timeZone:'America/Belem', year:'numeric', month:'2-digit', day:'2-digit'}).format(new Date()); if (/^\d{4}-\d{2}-\d{2}$/.test(p)) return p; } catch (e) {}
    return new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
  }
  var HOJE = hojeLocal();
  function dia(s){ return s.slice(0, 10); }
  function br(s){ return s.slice(8, 10) + '/' + s.slice(5, 7); }
  function hora(s){ return s.slice(11, 16); }
  function addD(s, n){ var d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function diasEntre(a, b){ return Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 864e5) + 1; }
  function periodos(){
    var mes1 = HOJE.slice(0, 8) + '01', fimAnt = addD(mes1, -1), iniAnt = fimAnt.slice(0, 8) + '01';
    return {'Hoje':[HOJE, HOJE], 'Ontem':[addD(HOJE, -1), addD(HOJE, -1)], '7 dias':[addD(HOJE, -6), HOJE], 'Este mês':[mes1, HOJE], 'Mês passado':[iniAnt, fimAnt]};
  }
  function intervalo(){ if (st.p === 'Personalizado' && st.de && st.ate) return [st.de, st.ate]; var p = periodos(); return p[st.p] || p['Ontem']; }
  function rotuloDoPeriodo(ini, fim){
    if (ini === fim) return ((st.p === 'Hoje' || st.p === 'Ontem') ? st.p.toLowerCase() + ', ' : '') + br(ini);
    var outroAno = ini.slice(0, 4) !== fim.slice(0, 4);
    return br(ini) + (outroAno ? '/' + ini.slice(2, 4) : '') + ' a ' + br(fim) + (outroAno ? '/' + fim.slice(2, 4) : '');
  }

  // ── DOM (todo texto do servidor entra por textContent) ──
  function el(tag, cls, txt){ var e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined && txt !== null) e.textContent = txt; return e; }
  function ad(pai){ for (var i = 1; i < arguments.length; i++) if (arguments[i]) pai.appendChild(arguments[i]); return pai; }
  function ico(svg){ var s = el('span', 'ico'); s.innerHTML = svg; s.style.display = 'inline-flex'; return s; }
  var SV = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">';
  var I = {
    leads: SV + '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    agenda: SV + '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/><path d="m9 16 2 2 4-4"/></svg>',
    veio: SV + '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>',
    fechou: SV + '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>',
    filtro: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5h18M6 12h12M10 19h4"/></svg>',
    cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>'
  };

  // ── servidor: só GET, com o login do Chatwoot de quem está usando ──
  var CACHE = {}, PEDINDO = {}, VALE_MS = 60000;
  function cab(){ var h = {}; if (S) { h['X-CW-Token'] = S.token; h['X-CW-Client'] = S.client; h['X-CW-Uid'] = S.uid; } return h; }
  function pedirSessao(){ try { window.parent.postMessage({ event: 'funil:pede-sessao' }, CW); } catch (e) {} }
  function erroDe(status, corpo, semResposta){
    var txt;
    if (semResposta) txt = 'Sem resposta do servidor (a conexão caiu ou demorou demais). Tente de novo.';
    else if (status === 403) txt = 'Esta tela é só para a administradora da conta.';
    else if (status === 401) txt = 'Sua sessão venceu. Entre no CRM de novo.';
    else if (status === 404) txt = 'Os relatórios ainda não foram ligados nesta conta.';
    else txt = corpo && typeof corpo.error === 'string' ? corpo.error : 'Não consegui carregar os relatórios agora. Tente de novo em instantes.';
    var e = new Error(txt); e.status = status; return e;
  }
  // 429 (muitas leituras ao mesmo tempo no servidor): espera 2 s e tenta UMA vez de novo antes de mostrar erro
  function pegar(de, ate){
    return pegarUma(de, ate).catch(function(e){
      if (e && e.status === 429) return new Promise(function(ok){ setTimeout(ok, 2000); }).then(function(){ return pegarUma(de, ate); });
      throw e;
    });
  }
  function pegarUma(de, ate){
    var k = (S ? S.uid : '') + '|' + CONTA_Q + '|' + de + '|' + ate;
    var c = CACHE[k]; if (c && Date.now() - c.t < VALE_MS) return Promise.resolve(c.d);
    if (PEDINDO[k]) return PEDINDO[k];
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null, corte = ctl ? setTimeout(function(){ ctl.abort(); }, 30000) : null;
    var p = fetch(comConta('/api/public/relatorios/leads?de=' + de + '&ate=' + ate), { method: 'GET', headers: cab(), signal: ctl ? ctl.signal : undefined }).then(function(r){
      return r.json().then(function(j){ return { ok: true, j: j }; }, function(){ return { ok: false, j: null }; }).then(function(x){
        if (!r.ok) throw erroDe(r.status, x.j, false);
        if (!x.ok || !x.j || !Array.isArray(x.j.linhas)) throw erroDe(502, null, false);
        CACHE[k] = { t: Date.now(), d: x.j };
        return x.j;
      });
    }, function(){ throw erroDe(0, null, true); }).then(function(x){ if (corte) clearTimeout(corte); delete PEDINDO[k]; return x; }, function(e){ if (corte) clearTimeout(corte); delete PEDINDO[k]; throw e; });
    PEDINDO[k] = p;
    return p;
  }

  // ── a conta: as contagens ──
  function filtrar(linhas){
    return linhas.filter(function(x){
      return (st.c === 'Todos' || x.c === st.c) && (st.o === 'Todas' || x.o === st.o) && (st.e === 'Todas' || x.e === st.e) && (st.a === 'Todos' || x.a === st.a)
        && (st.t === 'Todos' || (st.t === 'Retornos' ? x.r : !x.r));
    });
  }
  function noPeriodo(linhas, ini, fim){ return linhas.filter(function(x){ var d = dia(x.t); return d >= ini && d <= fim; }); }
  function K(a){
    var k = { n: a.length, ag: 0, co: 0, fe: 0 };
    a.forEach(function(x){ if (AG[x.e]) k.ag++; if (CO[x.e]) k.co++; if (x.e === 'Fechou') k.fe++; });
    return k;
  }
  function conta(a, k){ var m = {}; a.forEach(function(x){ m[x[k]] = (m[x[k]] || 0) + 1; }); return Object.keys(m).map(function(n){ return [n, m[n]]; }).sort(function(p, q){ return q[1] - p[1]; }); }
  function calc(){
    var iv = intervalo(), ini = iv[0], fim = iv[1], nd = diasEntre(ini, fim), pIni = addD(ini, -nd), pFim = addD(ini, -1);
    var L = D.a ? D.a.linhas : [], base = filtrar(L), P = noPeriodo(base, ini, fim);
    var d0 = ini === fim ? addD(fim, -13) : ini, dias = [], d;
    for (d = d0; d <= fim; d = addD(d, 1)) dias.push(d);
    var porDia = dias.map(function(x){ return base.filter(function(l){ return dia(l.t) === x; }).length; });
    var Pa = D.b ? noPeriodo(filtrar(D.b.linhas), pIni, pFim) : null;
    // os retornos do período (com os mesmos filtros, menos o «Tipo»): o que fica FORA da conta de «Leads novos»
    var tipoAntes = st.t; st.t = 'Retornos'; var rets = noPeriodo(filtrar(L), ini, fim).length; st.t = tipoAntes;
    return { ini: ini, fim: fim, base: base, P: P, Pa: Pa, k: K(P), ka: Pa ? K(Pa) : null, dias: dias, porDia: porDia, nd: nd, pIni: pIni, pFim: pFim, rets: rets, rotP: rotuloDoPeriodo(ini, fim) };
  }
  function pc(v, n){ return n ? Math.round(v * 100 / n) + '%' : '—'; }

  // ── peças da tela ──
  function delta(a, b, c){
    var d = a - b, q = c.nd === 1 ? 'em ' + br(c.pIni) : 'em ' + br(c.pIni) + '–' + br(c.pFim);
    var s = el('span', 'dl ' + (d > 0 ? 'up' : d < 0 ? 'dn' : ''), d > 0 ? '▲ ' + d + ' a mais que ' + q : d < 0 ? '▼ ' + (-d) + ' a menos que ' + q : '= igual a ' + q);
    s.title = 'Período anterior: ' + b; return s;
  }
  function cartao(icone, cor, fundo, rotulo, valor, linha, pri, dica){
    var c = el('div', 'card kp' + (pri ? ' pri' : ''));
    if (dica) { c.title = dica; c.style.cursor = 'help'; }
    var ic = el('div', 'ic'); ic.style.background = fundo; ic.style.color = cor; ic.appendChild(ico(I[icone]));
    var corpo = ad(el('div'), el('span', null, rotulo), el('b', null, String(valor)), linha);
    return ad(c, ic, corpo);
  }
  function tituloDosRetornos(c){
    if (!c.rets) return '';
    return c.rets + (c.rets === 1 ? ' retorno' : ' retornos') + (st.t === 'Novos' ? ' fora desta conta' : '') + ': quem já conversou antes ou veio do Kommo. Para ver, abra Filtros › Tipo.';
  }
  function cartoes(c){
    var n = c.k.n, comp = !!c.ka;
    var rot1 = st.t === 'Retornos' ? 'Retornos' : st.t === 'Todos' ? 'Leads (novos e retornos)' : 'Leads novos';
    var l1 = comp ? delta(n, c.ka.n, c) : el('span', 'dl', 'entraram ' + (c.ini === c.fim ? 'no dia' : 'no período'));
    var peq = function(v){ return el('small', null, pc(v, n) + ' dos leads'); };
    var k = el('div', 'kpis');
    return ad(k, cartao('leads', '#fff', 'rgba(255,255,255,.18)', rot1, n, l1, true, tituloDosRetornos(c)),
      cartao('agenda', '#0068c9', '#e8f3fe', 'Agendaram', c.k.ag, peq(c.k.ag)),
      cartao('veio', '#0068c9', '#e8f3fe', 'Compareceram', c.k.co, peq(c.k.co)),
      cartao('fechou', '#8a6400', '#fff5d6', 'Fecharam', c.k.fe, peq(c.k.fe)));
  }
  function media(c){ return c.porDia.reduce(function(a, b){ return a + b; }, 0) / (c.porDia.length || 1); }
  function grafico(c){
    var mx = Math.max.apply(null, [1].concat(c.porDia)), med = media(c), N = c.dias.length, passo = Math.max(3, Math.ceil(N / 12)), A = 140;
    var box = el('div', 'grafico'); box.style.gap = (N > 45 ? 2 : N > 20 ? 4 : 6) + 'px';
    var m = el('div', 'media'); m.style.bottom = (18 + med * A / mx) + 'px'; box.appendChild(m);
    c.porDia.forEach(function(v, i){
      var d = c.dias[i], col = el('div', 'c' + (d >= c.ini && d <= c.fim ? ' n' : '') + (d === HOJE ? ' h' : ''));
      col.title = br(d) + ': ' + v + ' ' + (v === 1 ? 'lead' : 'leads');
      var b = el('i'); b.style.height = (v * A / mx) + 'px';
      // com mais de 31 dias o número em cima da barra some e o eixo mostra só algumas datas
      ad(col, el('em', null, N > 31 ? '' : (v ? String(v) : '')), b, el('span', null, d === HOJE ? 'hoje' : (N > 16 ? (i % passo === 0 ? br(d) : '') : br(d))));
      box.appendChild(col);
    });
    return box;
  }
  function pilula(e){ var p = el('span', 'pil'), i = el('i'); i.style.background = COR[e] || '#c4cbd0'; return ad(p, i, document.createTextNode(e)); }
  function tabela(a){
    var card = el('div', 'card'), h = el('h2', null, 'Leads '); h.appendChild(el('span', 'mut', String(a.length))); card.appendChild(h);
    if (!a.length) { card.appendChild(el('div', 'vazio', 'Nenhum lead nesse período com esses filtros')); return card; }
    var limite = st.tudo ? Math.min(a.length, MAX_LINHAS_NA_TELA) : MOSTRA, t = el('table'), cb = el('thead'), tr = el('tr');
    ['Chegou', 'Nome', 'Origem', 'Etapa', 'Atendente'].forEach(function(x){ tr.appendChild(el('th', null, x)); });
    cb.appendChild(tr); t.appendChild(cb);
    var tb = el('tbody');
    a.slice(0, limite).forEach(function(x){
      var l = el('tr', 'l'); l.setAttribute('data-id', String(x.id)); l.title = 'Abrir a conversa';
      var nm = el('td', 'nm', x.n);
      if (x.r) { var rt = el('span', 'ret', 'retorno'); rt.title = 'Já tinha conversado antes ou veio do Kommo'; nm.appendChild(rt); }
      ad(l, el('td', null, br(x.t) + ' · ' + hora(x.t)), nm, el('td', null, x.o), ad(el('td'), pilula(x.e)), el('td', null, x.a === 'Sem atendente' ? '—' : x.a.split(' ')[0]));
      tb.appendChild(l);
    });
    t.appendChild(tb); card.appendChild(t);
    if (a.length > MOSTRA) { var m = el('button', 'mais', st.tudo ? 'Mostrar menos' : 'Ver todos os ' + a.length); m.type = 'button'; m.setAttribute('data-tudo', '1'); card.appendChild(m); }
    if (st.tudo && a.length > MAX_LINHAS_NA_TELA) card.appendChild(el('div', 'vazio', 'Mostrando os ' + MAX_LINHAS_NA_TELA + ' mais recentes de ' + a.length + '. Use os filtros para ver o resto.'));
    return card;
  }
  function corpoDoPainel(c){
    var n = c.k.n, og = conta(c.P, 'o');
    var g = el('div', 'card'), h = el('h2', null, 'Leads por dia'), dir = el('span', 'dir');
    ad(dir, el('i', 'tr'), document.createTextNode('média ' + media(c).toFixed(1).replace('.', ',') + ' por dia')); h.appendChild(dir);
    ad(g, h, grafico(c));
    var v = el('div', 'card'); v.appendChild(el('h2', null, 'De onde vieram'));
    if (!og.length) v.appendChild(el('div', 'vazio', '—'));
    og.forEach(function(par){
      var o = el('div', 'og'), tx = el('div'), b = el('div', 'b'), f = el('i');
      f.style.width = (par[1] * 100 / n) + '%'; f.style.background = par[0] === 'Anúncio' ? '#0080f0' : '#f0b000';
      ad(tx, el('b', null, String(par[1])), el('span', null, par[0]));
      ad(o, tx, el('em', null, pc(par[1], n)), ad(b, f)); v.appendChild(o);
    });
    var g2 = el('div', 'g2'); ad(g2, g, v);
    var cx = el('div', 'corpo-i'); cx.style.display = 'grid'; cx.style.gap = '16px';
    return ad(cx, cartoes(c), g2, tabela(c.P));
  }

  // ── filtros ──
  function opcoes(k){
    var vistos = {};
    LISTA.forEach(function(x){ vistos[x[k]] = 1; });
    return [TODO[k]].concat(Object.keys(vistos).sort());
  }
  function seletor(k){
    var s = el('select', st[k] !== TODO[k] ? 'on' : ''); s.setAttribute('data-k', k);
    if (k === 't') TIPOS.forEach(function(t){ var o = el('option', null, t[1]); o.value = t[0]; if (t[0] === st.t) o.selected = true; s.appendChild(o); });
    else opcoes(k).forEach(function(v){ var o = el('option', null, v === TODO[k] ? ROT[k] + ': ' + v.toLowerCase() : v); o.value = v; if (v === st[k]) o.selected = true; s.appendChild(o); });
    return s;
  }
  function botao(cls, txt, attr, val){ var b = el('button', cls, txt); b.type = 'button'; if (attr) b.setAttribute(attr, val === undefined ? '1' : val); return b; }

  function topo(c){
    var top = el('div', 'top'), l1 = el('div', 'l1'), logo = el('img', 'logo'); logo.src = LOGO; logo.alt = 'Doutor Digital';
    var tt = el('div', 'tt'), sub = el('span', 'sub');
    var un = UNIDADE ? UNIDADE + ' · ' : '';
    ad(sub, document.createTextNode(un), el('b', null, c.rotP));
    ad(tt, el('h1', null, 'Relatórios'), sub);
    ad(l1, logo, tt);
    if (window.parent !== window) ad(l1, botao('x', '✕ Fechar', 'data-fechar'));
    top.appendChild(l1);
    var chips = el('div', 'chips');
    PERIODOS.forEach(function(p){
      var b = botao('chip' + (p === st.p ? ' on' : ''), '', 'data-p', p);
      if (p === 'Personalizado') b.innerHTML = I.cal;
      b.appendChild(document.createTextNode(p === 'Personalizado' ? ' ' + p : p)); chips.appendChild(b);
    });
    if (st.p === 'Personalizado') {
      var per = el('span', 'per'), l = el('label', null, 'de '), a = el('label', null, 'até ');
      var i1 = el('input'), i2 = el('input'); i1.type = i2.type = 'date'; i1.value = c.ini; i2.value = c.fim; i1.max = i2.max = HOJE; i1.setAttribute('data-d', 'de'); i2.setAttribute('data-d', 'ate');
      ad(per, ad(l, i1), ad(a, i2)); chips.appendChild(per);
    }
    chips.appendChild(el('span', 'esp'));
    var ativos = Object.keys(ROT).filter(function(k){ return st[k] !== TODO[k]; });
    ativos.forEach(function(k){
      var b = botao('fa', '', 'data-limpa', k), valor = k === 't' ? TIPO_PILULA[st.t] : st[k];
      b.title = 'Tirar este filtro'; ad(b, document.createTextNode(ROT[k] + ': '), el('b', null, valor), document.createTextNode(' ✕')); chips.appendChild(b);
    });
    var fb = botao('fb' + (st.fo || ativos.length ? ' on' : ''), '', 'data-fo'); fb.innerHTML = I.filtro;
    fb.appendChild(document.createTextNode(' Filtros'));
    if (ativos.length) { fb.appendChild(document.createTextNode(' ')); fb.appendChild(el('em', null, String(ativos.length))); }
    chips.appendChild(fb); top.appendChild(chips);
    if (st.fo) {
      var fl = el('div', 'fl');
      ['c', 'o', 'e', 'a', 't'].forEach(function(k){ fl.appendChild(seletor(k)); });
      if (ativos.length) fl.appendChild(botao('lk', 'Limpar filtros', 'data-limpa', '*'));
      top.appendChild(fl);
    }
    return top;
  }

  function pinta(){
    var rolagem = document.documentElement.scrollTop || document.body.scrollTop || 0;
    var c = calc(), corpo = el('div', 'corpo');
    if (D.erro) corpo.appendChild(el('div', 'aviso erro', D.erro));
    else if (!S && !D.a && SEM_SESSAO) corpo.appendChild(el('div', 'aviso', 'Abra esta tela pelo menu do CRM (Relatórios), já logada.'));
    else if (!D.a) corpo.appendChild(el('div', 'vazio', 'Carregando…'));
    else {
      if (D.a.truncado) corpo.appendChild(el('div', 'aviso', 'Este período tem conversas demais para uma tela só: mostrando as mais recentes. Escolha um período menor.'));
      corpo.appendChild(corpoDoPainel(c));
    }
    R.textContent = ''; ad(R, topo(c), corpo);
    try { window.scrollTo(0, rolagem); } catch (e) {}
  }

  // ── carregar (o período e, à parte, o anterior) ──
  function carregar(){
    var iv = intervalo(), ini = iv[0], fim = iv[1], nd = diasEntre(ini, fim), pIni = addD(ini, -nd), pFim = addD(ini, -1);
    var d0 = ini === fim ? addD(fim, -13) : ini, de = d0 < ini ? d0 : ini, token = ++GERACAO;
    // o período mudou: a leitura de antes não cobre este (nada de número de um período na tela de outro)
    D.a = null; D.b = null; D.erro = null; pinta();
    if (!S) return;
    pegar(de, fim).then(function(a){
      if (token !== GERACAO) return;
      if (/^\d{4}-\d{2}-\d{2}$/.test(a.hoje || '')) HOJE = a.hoje;
      UNIDADE = typeof a.unidade === 'string' ? a.unidade : ''; LISTA = a.linhas;
      // o período anterior só entra se começa DEPOIS (ou no mesmo dia) da 1ª conversa da conta: comparar com o que não existia engana
      var cabe = a.primeira && pIni >= a.primeira;
      var pb = cabe ? pegar(pIni, pFim).catch(function(){ return null; }) : Promise.resolve(null);
      return pb.then(function(b){ if (token !== GERACAO) return; D.a = a; D.b = (b && !b.truncado) ? b : null; pinta(); });  // anterior cortado em 20 mil linhas = sem comparação (contaria a menos)
    }).catch(function(e){
      if (token !== GERACAO) return;
      D.erro = e && e.message ? e.message : 'Não consegui carregar os relatórios agora.';
      if (e && e.status === 401) SESSAO_RUIM = S && S.token;
      pinta();
    });
  }

  // ── cliques ──
  R.addEventListener('click', function(ev){
    var g = function(s){ return ev.target.closest ? ev.target.closest(s) : null; }, b;
    if ((b = g('[data-p]'))) {
      if (b.getAttribute('data-p') === 'Personalizado' && st.p !== 'Personalizado') { var iv = intervalo(); st.de = iv[0]; st.ate = iv[1]; }
      st.p = b.getAttribute('data-p'); st.tudo = false; carregar();
      if (st.p === 'Personalizado') { var i = R.querySelector('input[data-d="de"]'); if (i) i.focus(); }
      return;
    }
    if (g('[data-fo]')) { st.fo = !st.fo; pinta(); return; }
    if ((b = g('[data-limpa]'))) { var k = b.getAttribute('data-limpa'); (k === '*' ? Object.keys(ROT) : [k]).forEach(function(x){ st[x] = TODO[x]; }); st.tudo = false; pinta(); return; }
    if (g('[data-tudo]')) { st.tudo = !st.tudo; pinta(); return; }
    if (g('[data-fechar]')) { try { window.parent.postMessage({ event: 'funil:fechar' }, CW); } catch (e) {} return; }
    if ((b = g('[data-id]'))) { var id = Number(b.getAttribute('data-id')); if (id > 0) { try { window.parent.postMessage({ event: 'funil:abrir-conversa', id: id }, CW); } catch (e) {} } }
  });
  R.addEventListener('change', function(ev){
    var s = ev.target.closest ? ev.target.closest('select[data-k]') : null;
    if (s) { st[s.getAttribute('data-k')] = s.value; st.tudo = false; pinta(); return; }
    var d = ev.target.closest ? ev.target.closest('input[data-d]') : null;
    if (d && d.value) {
      st[d.getAttribute('data-d')] = d.value > HOJE ? HOJE : d.value;
      if (st.de > st.ate) { var t = st.de; st.de = st.ate; st.ate = t; }
      // o servidor entrega até 400 dias de uma vez: passou disso, a data de início anda para dentro
      if (diasEntre(st.de, st.ate) > MAX_DIAS) st.de = addD(st.ate, -(MAX_DIAS - 1));
      st.tudo = false; carregar();
    }
  });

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
  pinta();
  pedirSessao(); setTimeout(function(){ if (!S) pedirSessao(); }, 1500);
  setTimeout(function(){ if (!S) { SEM_SESSAO = true; pinta(); } }, 6000);
})();
</script></body></html>`;

/** A página. `origemChatwoot` = a origem do Chatwoot (só ela fala com a página por postMessage); `logo` = a logo como data URI. */
export function paginaDosRelatorios(origemChatwoot: string, logo: string): string {
  return comContaNaPagina(PAGINA.split('__ORIGEM_CW__').join(`origemDoPai(${JSON.stringify(origemChatwoot)})`).split('__LOGO_DD__').join(logo));
}
