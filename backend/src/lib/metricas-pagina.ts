/**
 * A tela «Métricas» do CRM (Chatwoot) — P8 da «API Doutor Digital de Métricas da Meta». SÓ para a gestão da conta (administradora ou gestor), no menu do CRM,
 * dentro de «Hoje», ao lado de «Marketing» e «Gestor». Ela só LÊ a API `/api/v1` (fontes, custo do WhatsApp, modelos): não escreve nada e não fala com a Meta.
 *
 * Como é servida e autenticada: igual às telas Tarefas/Agente/Robôs/Disparos (`/funil/<tela>`). A página em si não traz dado nenhum (é só a moldura); a
 * sessão chega do menu do Chatwoot por postMessage (`funil:pede-sessao` → `funil-sessao`, com checagem de origem), a conta vem do `?conta=N` do iframe
 * (só um PEDIDO: o servidor confere) e TODA chamada leva `X-CW-Token/Client/Uid`. Quem manda é a API: agente comum recebe 403 e a tela só mostra o aviso.
 *
 * Leve (o Rails do CRM sofreu com robôs em 27/11): ao abrir são 2 chamadas (custo + fontes); modelos só quando a pessoa abre a aba; cada resposta fica
 * guardada 5 min neste navegador (por conta e por login) e «Atualizar» pede de novo. Nada de relógio que consulta sozinho.
 *
 * Todo texto que vem do servidor entra por textContent (nunca innerHTML). O JavaScript não usa crase nem `${`, nem `?.`, `??` ou lookbehind (iPhone antigo
 * derruba o script inteiro): a página é um String.raw e só `__ORIGEM_CW__` e `__LOGO_DD__` são trocados. Os textos e as contas ficam em `metricas-tela-js.ts`.
 */
import { LOGO_DD_PNG } from './marca-dd.js';
import { comContaNaPagina } from './conta-no-navegador.js';
import { comMetricasNaPagina } from './metricas-tela-js.js';

const PAGINA = String.raw`<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Métricas</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:opsz,wght@14..32,400..700&display=swap" rel="stylesheet">
<style>
:root{--app:#f7f7f7;--node:#fff;--ink:#1c2024;--ink-2:#60646c;--line:#e2e3e7;--brand:#2781f6;--brand-soft:#e9f3ff;--send:#29a71a;--ruim:#ca244d;--aviso:#8f5300;--aviso-forte:#ffb224;--shadow:0 1px 2px rgba(28,32,36,.06),0 6px 18px rgba(28,32,36,.08);--f-ui:Inter,-apple-system,system-ui,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Tahoma,Arial,sans-serif;--f-head:Inter,-apple-system,system-ui,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Tahoma,Arial,sans-serif}
@media (prefers-color-scheme:dark){:root{color-scheme:dark;--app:#1c1d20;--node:#1d1e24;--ink:#edeef0;--ink-2:#b0b4ba;--line:#2e2d32;--brand:#2781f6;--brand-soft:#0f2748;--ruim:#ff6b8f;--aviso:#ffca16;--shadow:0 1px 2px rgba(0,0,0,.4),0 8px 22px rgba(0,0,0,.35)}}
*{box-sizing:border-box}html{min-height:100%}
body{margin:0;background:var(--app);color:var(--ink);font:14px/1.45 var(--f-ui);min-height:100%;padding:0 max(16px,env(safe-area-inset-right,0px)) 32px max(16px,env(safe-area-inset-left,0px))}
[hidden]{display:none!important}
.topo{display:flex;align-items:center;gap:10px;padding-block:12px;flex-wrap:wrap}
.logo{width:28px;height:28px;display:block;flex:none}
.topo b{font:700 17px var(--f-head)}
.topo .un{margin-left:auto;display:flex;align-items:center;gap:8px;flex-wrap:wrap;color:var(--ink-2);font-size:13px}
.pill{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;font:600 12px var(--f-ui);background:var(--brand-soft);color:var(--brand);white-space:nowrap}
.pill.seco{background:color-mix(in srgb,var(--aviso-forte) 22%,transparent);color:var(--aviso)}
.pill.vivo{background:color-mix(in srgb,var(--send) 18%,transparent);color:var(--send)}
.pill.off{background:var(--app);color:var(--ink-2);border:1px solid var(--line)}
.pill.ruim{background:color-mix(in srgb,var(--ruim) 15%,transparent);color:var(--ruim)}
.pill.est::before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor}
.faixa{margin:0 0 12px;padding:11px 14px;border:1px solid var(--line);border-left-width:5px;border-radius:10px;background:var(--node);font-size:13.5px}
.faixa.erro{border-color:var(--ruim);color:var(--ruim)}
.faixa.seco{border-color:var(--aviso-forte);background:color-mix(in srgb,var(--aviso-forte) 12%,var(--node))}
.palco{max-width:980px;min-width:0}
.barra{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:12px}
.abas{min-width:0;display:flex;gap:4px;flex-wrap:wrap;background:var(--node);border:1px solid var(--line);border-radius:11px;padding:3px}
.aba{appearance:none;border:0;background:transparent;color:var(--ink-2);border-radius:8px;padding:7px 12px;min-height:36px;font:600 13.5px var(--f-ui);cursor:pointer;display:inline-flex;gap:6px;align-items:center;white-space:nowrap}
.aba[aria-pressed=true]{background:var(--brand-soft);color:var(--brand)}
.barra .dir{margin-left:auto;display:flex;gap:8px;align-items:center}
.bt{appearance:none;border:1px solid var(--line);background:var(--node);color:var(--ink);border-radius:9px;padding:8px 14px;min-height:38px;font:600 13.5px var(--f-ui);cursor:pointer;display:inline-flex;gap:6px;align-items:center;justify-content:center;white-space:nowrap}
.bt:disabled{opacity:.5;cursor:default}
.bt:focus-visible,.chip:focus-visible,.aba:focus-visible{outline:2px solid var(--brand);outline-offset:2px}
.filtro{display:grid;gap:6px;margin-bottom:14px}
.filtro .rot{font:600 13px var(--f-ui)}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chip{appearance:none;border:1px solid var(--line);background:var(--node);color:var(--ink);border-radius:999px;padding:5px 12px;min-height:34px;font:500 13px var(--f-ui);cursor:pointer}
.chip[aria-pressed=true]{background:var(--brand-soft);border-color:var(--brand);color:var(--brand);font-weight:600}
.dica{color:var(--ink-2);font-size:12.5px}
.vazio{padding:28px 14px;color:var(--ink-2);text-align:center;background:var(--node);border:1px dashed var(--line);border-radius:14px}
.grade{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:12px;margin-bottom:14px}
.card{background:var(--node);border:1px solid var(--line);border-radius:14px;padding:16px;display:grid;gap:12px;box-shadow:var(--shadow);min-width:0;margin-bottom:14px;align-content:start}
.grade .card{margin-bottom:0}
.card-topo{display:flex;gap:8px 10px;align-items:center;flex-wrap:wrap}
.card-topo b{font:700 15.5px var(--f-head);overflow-wrap:anywhere}
.card-topo .pill{margin-left:auto}
.card h3{margin:0;font:600 13px var(--f-ui);color:var(--ink-2)}
.grande{font:700 26px/1.15 var(--f-head);overflow-wrap:anywhere}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}
.stat{display:grid;gap:2px;min-width:0}
.stat span{color:var(--ink-2);font-size:12.5px}
.stat b{font:700 18px var(--f-head);overflow-wrap:anywhere}
.nota{margin:0;font-size:13px;color:var(--ink-2);overflow-wrap:anywhere}
.nota.seco{color:var(--aviso)}
.nota.ruim{color:var(--ruim)}
.linhas{display:grid;gap:0;border-top:1px solid var(--line)}
.lin{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:4px 14px;align-items:baseline;padding:8px 0;border-bottom:1px solid var(--line);font-size:13.5px}
.lin .n{overflow-wrap:anywhere}
.lin .v{font-variant-numeric:tabular-nums;text-align:right;color:var(--ink-2)}
.lin .v.f{color:var(--ink);font-weight:600}
.lin.cab{font:600 12px var(--f-ui);color:var(--ink-2);padding:6px 0}
.modelo{display:grid;grid-template-columns:minmax(0,1fr) repeat(4,minmax(54px,auto));gap:4px 12px;align-items:baseline;padding:8px 0;border-bottom:1px solid var(--line);font-size:13.5px}
.modelo .n{overflow-wrap:anywhere}
.modelo .v{font-variant-numeric:tabular-nums;text-align:right}
.modelo.cab{font:600 12px var(--f-ui);color:var(--ink-2);padding:6px 0}
.rolavel{overflow-x:auto}
.fonte{display:grid;grid-template-columns:minmax(150px,230px) auto minmax(0,1fr);gap:4px 14px;align-items:start;padding:10px 0;border-bottom:1px solid var(--line)}
.fonte b{font:600 13.5px var(--f-ui)}
.fonte p{margin:0;color:var(--ink-2);font-size:13px;overflow-wrap:anywhere}
.nota-fim{margin:4px 0 0;color:var(--ink-2);font-size:12.5px}
@media (max-width:640px){.fonte{grid-template-columns:1fr auto}.fonte p{grid-column:1/-1}}
@media (max-width:520px){.abas{flex-wrap:nowrap;max-width:100%;overflow-x:auto}.aba{padding:7px 9px;flex:none}body{padding-left:max(12px,env(safe-area-inset-left,0px));padding-right:max(12px,env(safe-area-inset-right,0px))}.card{padding:14px}.topo .un{margin-left:0;width:100%}.barra .dir{margin-left:0;width:100%}.barra .dir .bt{flex:1}.modelo{grid-template-columns:minmax(0,1fr) repeat(2,minmax(54px,auto))}.modelo .ocultar-cel{display:none}.grande{font-size:23px}}
</style></head><body>
<div class="topo"><img class="logo" src="__LOGO_DD__" alt="Doutor Digital" width="28" height="28"><b>Métricas</b>
  <span class="un"><span class="pill off">Só a gestão da clínica vê esta tela</span></span></div>
<div id="avisos"></div>
<div class="palco" id="corpo" hidden>
  <div class="barra">
    <div class="abas" id="abas" role="group" aria-label="O que ver"></div>
    <div class="dir"><button class="bt" type="button" id="btAtualizar">Atualizar</button></div>
  </div>
  <div class="filtro" id="filtro" hidden></div>
  <div id="conteudo"></div>
</div>
<script>
(function(){
  var CW = __ORIGEM_CW__, S = null, ABA = 'custos', PERIODO = '7d', GERACAO = 0, ABERTA = false;
  var $ = function(id){ return document.getElementById(id); };
  function el(tag, cls, txt){ var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function limpar(n){ while (n.firstChild) n.removeChild(n.firstChild); return n; }
  function guardar(k, v){ try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
  function lerGuardado(k){ try { return localStorage.getItem(k); } catch (e) { return null; } }
  function aviso(txt, tipo){ var a = limpar($('avisos')); if (txt) a.appendChild(el('div', 'faixa' + (tipo ? ' ' + tipo : ''), txt)); }

  /*__CONTA_JS__*/
  /*__METRICAS_JS__*/

  // ── servidor: só GET, com o login do Chatwoot de quem está usando; cada resposta boa fica 5 min neste navegador (por conta e por login) ──
  var VALE_MS = 300000, CACHE = {}, PEDINDO = {};
  function cab(){ var h = {}; if (S) { h['X-CW-Token'] = S.token; h['X-CW-Client'] = S.client; h['X-CW-Uid'] = S.uid; } return h; }
  function pedirSessao(){ try { window.parent.postMessage({ event: 'funil:pede-sessao' }, CW); } catch (e) {} }
  function chaveDoCache(caminho){ return 'metricas:' + CONTA_Q + ':' + (S ? S.uid : '') + ':' + caminho; }
  function lerCache(k){
    var h = CACHE[k];
    if (!h) { try { var s = sessionStorage.getItem(k); if (s) h = JSON.parse(s); } catch (e) { h = null; } }
    if (h && typeof h.t === 'number' && Date.now() - h.t < VALE_MS) { CACHE[k] = h; return h; }
    return null;
  }
  function guardarCache(k, d){ var h = { t: Date.now(), d: d }; CACHE[k] = h; try { sessionStorage.setItem(k, JSON.stringify(h)); } catch (e) {} }
  function esquecerCache(){ CACHE = {}; try { var k = []; for (var i = 0; i < sessionStorage.length; i++) { var n = sessionStorage.key(i); if (n && n.indexOf('metricas:') === 0) k.push(n); } k.forEach(function(n){ sessionStorage.removeItem(n); }); } catch (e) {} }
  function erroDe(status, corpo, semResposta){
    var m = semResposta ? { tipo: 'tente', texto: 'Sem resposta do servidor (a conexão caiu ou demorou demais). Toque em «Atualizar».' } : mensagemDoErro(status, corpo);
    var er = new Error(m.texto); er.tipo = m.tipo; er.status = status; return er;
  }
  // devolve { d: o JSON, t: quando foi lido } — do cache se for recente e ninguém pediu «Atualizar»
  function pegar(caminho, forcar){
    var k = chaveDoCache(caminho);
    if (!forcar) { var h = lerCache(k); if (h) return Promise.resolve(h); }
    if (PEDINDO[k]) return PEDINDO[k];
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null, corte = ctl ? setTimeout(function(){ ctl.abort(); }, 25000) : null;
    var p = fetch(comConta(caminho), { method: 'GET', headers: cab(), signal: ctl ? ctl.signal : undefined }).then(function(r){
      return r.json().catch(function(){ return {}; }).then(function(j){
        if (!r.ok) throw erroDe(r.status, j, false);
        guardarCache(k, j);
        return CACHE[k];
      });
    }, function(){ throw erroDe(0, null, true); }).then(function(x){ if (corte) clearTimeout(corte); delete PEDINDO[k]; return x; }, function(e){ if (corte) clearTimeout(corte); delete PEDINDO[k]; throw e; });
    PEDINDO[k] = p;
    return p;
  }

  // ── blocos de tela ──
  function pill(txt, classe){ return el('span', 'pill est ' + (classe || ''), txt); }
  function stat(rotulo, valor){ var s = el('div', 'stat'); s.appendChild(el('span', null, rotulo)); s.appendChild(el('b', null, valor)); return s; }
  function cartao(titulo, rotuloPill, classePill){
    var c = el('div', 'card'), t = el('div', 'card-topo'); t.appendChild(el('b', null, titulo));
    if (rotuloPill) t.appendChild(pill(rotuloPill, classePill)); c.appendChild(t); return c;
  }
  function dataDoPeriodo(p){ return p && p.de ? (p.de === p.ate ? diaCurto(p.de) : diaCurto(p.de) + ' a ' + diaCurto(p.ate)) : ''; }
  var PERIODOS = [['hoje', 'Hoje'], ['7d', 'Últimos 7 dias'], ['15d', 'Últimos 15 dias'], ['mes', 'Este mês'], ['mes_anterior', 'Mês passado']];
  function desenharFiltro(c){
    var f = limpar($('filtro')); f.hidden = !(ABA === 'custos' || ABA === 'modelos'); if (f.hidden) return;
    f.appendChild(el('span', 'rot', 'Período'));
    var chips = el('div', 'chips');
    PERIODOS.forEach(function(p){
      var b = el('button', 'chip', p[1]); b.type = 'button'; b.setAttribute('aria-pressed', PERIODO === p[0] ? 'true' : 'false');
      b.onclick = function(){ if (PERIODO === p[0]) return; PERIODO = p[0]; guardar('metricas:periodo', PERIODO); mostrar(false); };
      chips.appendChild(b);
    });
    f.appendChild(chips);
    var txt = c && c.periodo ? 'Mostrando ' + dataDoPeriodo(c.periodo) + (ABA === 'custos' ? ', comparado com o período anterior.' : '.') : '';
    if (txt) f.appendChild(el('span', 'dica', txt));
  }
  function desenharAbas(){
    var a = limpar($('abas'));
    [['custos', 'Custo do WhatsApp'], ['modelos', 'Modelos de mensagem'], ['fontes', 'Situação das fontes'], ['breve', 'Em breve']].forEach(function(x){
      var b = el('button', 'aba', x[1]); b.type = 'button'; b.setAttribute('aria-pressed', ABA === x[0] ? 'true' : 'false');
      b.onclick = function(){ if (ABA === x[0]) return; ABA = x[0]; desenharAbas(); mostrar(false); };
      a.appendChild(b);
    });
  }

  // ── aba: custo do WhatsApp ──
  function desenharTotais(c, box){
    var d = c.dados, totais = d.totaisPorMoeda || [], grade = el('div', 'grade');
    if (!totais.length) {
      var v = cartao('Total', null); v.appendChild(el('p', 'nota', 'Ainda não há custo do WhatsApp para somar: nenhuma clínica desta conta tem custo recebido da Meta.')); box.appendChild(v); return;
    }
    totais.forEach(function(t){
      var k = el('div', 'card'); k.appendChild(el('h3', null, 'Total em ' + moedaNome(t.moeda)));
      k.appendChild(el('div', 'grande', dinheiroTxt(t.custo)));
      var linha = numeroTxt(t.volume) + ' mensagens · ' + t.unidades + (t.unidades === 1 ? ' clínica' : ' clínicas'); if (t.volume == null) linha = 'sem mensagens contadas ainda';
      k.appendChild(el('p', 'nota', linha));
      var av = avisoDeDados(t.completo, null, c.completoAte, c.periodo);
      if (av) k.appendChild(el('p', av.leve ? 'nota' : 'nota seco', av.leve ? 'Dados até ' + diaCurto(c.completoAte) + ': o último dia ainda não chegou da Meta.' : 'Atenção: ' + av.txt + '. O que ficou fora disso ainda não chegou da Meta (veja cada clínica abaixo).'));
      var v = variacaoDaMoeda(d.unidades || [], t.moeda);
      if (v.pct !== null) k.appendChild(el('p', 'nota', 'O custo ' + variacaoTxt(v.pct) + (v.inteira ? '.' : ' (só os dias que já chegaram nos dois períodos).')));
      grade.appendChild(k);
    });
    box.appendChild(grade);
  }
  function desenharUnidadeDoCusto(u, fontes, periodo, box){
    var c = cartao(u.nome, u.moeda ? 'cobrado em ' + moedaNome(u.moeda) : 'sem custo ainda', u.moeda ? 'vivo' : 'off');
    if (!u.moeda) {
      var fc = null; (fontes || []).forEach(function(f){ if (f.fonte === 'whatsapp_custo') fc = f; });
      c.appendChild(el('p', 'nota', fc ? situacaoDaFonte(fc).texto : 'Nenhum custo do WhatsApp chegou da Meta para esta clínica ainda.'));
      box.appendChild(c); return;
    }
    var av = avisoDeDados(u.completo, u.completoDesde, u.completoAte, periodo), ate = av ? av.txt : '';
    if (u.custo == null) {
      c.appendChild(el('p', 'nota seco', 'Nenhum dia deste período chegou da Meta ainda' + (u.completoAte ? ' (dados até ' + diaCurto(u.completoAte) + ')' : '') + '. Isto não é zero: é número que ainda não chegou.'));
      box.appendChild(c); return;
    }
    var st = el('div', 'stats');
    st.appendChild(stat(av && !av.leve ? 'Custo (' + ate + ')' : 'Custo no período', dinheiroTxt(u.custo)));
    st.appendChild(stat('Mensagens enviadas', numeroTxt(u.volume)));
    st.appendChild(stat('Custo médio por mensagem', u.custoPorMensagem ? dinheiroTxt(u.custoPorMensagem, 4) : '—'));
    c.appendChild(st);
    if (av) c.appendChild(el('p', av.leve ? 'nota' : 'nota seco', av.leve ? 'O último dia do período ainda não chegou da Meta (' + ate + ').' : 'Atenção: ' + ate + '. Os dias fora disso ainda não chegaram da Meta, então o total mostra só o que já chegou.'));
    var cp = u.comparacao;
    if (cp) {
      if (!cp.atual || !cp.anterior) c.appendChild(el('p', 'nota', 'Ainda não há dias em comum com o período anterior para comparar.'));
      else {
        c.appendChild(el('p', 'nota', 'Período anterior (' + dataDoPeriodo(cp.anterior) + '): ' + dinheiroTxt(cp.anterior.custo) + ' em ' + numeroTxt(cp.anterior.volume) + ' mensagens. O custo ' + variacaoTxt(cp.variacaoCustoPct) + '.'));
        if (!cp.completo && cp.cortadoEm) c.appendChild(el('p', 'nota seco', 'Comparação só até ' + diaCurto(cp.cortadoEm) + ': são os dias que já chegaram nos dois períodos.'));
      }
    }
    if (u.porCategoria && u.porCategoria.length) {
      c.appendChild(el('h3', null, 'Para onde foi o dinheiro'));
      var l = el('div', 'linhas'), h = el('div', 'lin cab'); h.appendChild(el('span', 'n', 'Tipo de mensagem')); h.appendChild(el('span', 'v', 'Mensagens')); h.appendChild(el('span', 'v', 'Custo')); l.appendChild(h);
      u.porCategoria.forEach(function(x){
        var r = el('div', 'lin'); r.appendChild(el('span', 'n', nomeDaCategoria(x.categoria))); r.appendChild(el('span', 'v', numeroTxt(x.volume))); r.appendChild(el('span', 'v f', dinheiroTxt(x.custo)));
        l.appendChild(r);
      });
      c.appendChild(l);
    }
    box.appendChild(c);
  }
  function desenharCustos(c, fontesResp){
    var box = limpar($('conteudo')), porSlug = {};
    if (fontesResp && fontesResp.dados) (fontesResp.dados.unidades || []).forEach(function(u){ porSlug[u.unidade] = u.fontes; });
    desenharTotais(c, box);
    (c.dados.unidades || []).forEach(function(u){ desenharUnidadeDoCusto(u, porSlug[u.unidade], c.periodo, box); });
    box.appendChild(el('p', 'nota-fim', 'Dólar e real nunca são somados: cada clínica aparece na moeda em que a Meta cobra. Os dias são os da Meta (o fim da noite pode cair no dia seguinte). O que ainda não chegou da Meta aparece como «dados até…», nunca como zero.'));
  }

  // ── aba: modelos ──
  function taxaTxt(p){ return p == null ? '—' : numeroTxt(p, 1) + '%'; }
  function desenharModelos(m){
    var box = limpar($('conteudo')), unidades = (m.dados && m.dados.unidades) || [];
    unidades.forEach(function(u){
      var s = situacaoDosModelos(u.insights), c = cartao(u.nome, s.rotulo, s.classe);
      if (!s.ok) { c.appendChild(el('p', 'nota' + (s.classe === 'ruim' ? ' ruim' : s.classe === 'seco' ? ' seco' : ''), s.texto)); box.appendChild(c); return; }
      var t = u.totais || {}, st = el('div', 'stats');
      st.appendChild(stat('Enviadas', numeroTxt(t.enviadas)));
      st.appendChild(stat('Chegaram ao paciente', numeroTxt(t.entregues) + ' (' + taxaTxt(t.taxaEntrega) + ')'));
      st.appendChild(stat('Foram lidas', numeroTxt(t.lidas) + ' (' + taxaTxt(t.taxaLeitura) + ')'));
      c.appendChild(st);
      var rol = el('div', 'rolavel'), h = el('div', 'modelo cab');
      h.appendChild(el('span', 'n', 'Modelo')); h.appendChild(el('span', 'v', 'Enviadas')); h.appendChild(el('span', 'v', 'Chegaram')); h.appendChild(el('span', 'v ocultar-cel', 'Lidas')); h.appendChild(el('span', 'v ocultar-cel', 'Cliques'));
      rol.appendChild(h);
      (u.modelos || []).forEach(function(x){
        var r = el('div', 'modelo'); r.appendChild(el('span', 'n', x.nome)); r.appendChild(el('span', 'v', numeroTxt(x.enviadas))); r.appendChild(el('span', 'v', taxaTxt(x.taxaEntrega)));
        r.appendChild(el('span', 'v ocultar-cel', taxaTxt(x.taxaLeitura))); r.appendChild(el('span', 'v ocultar-cel', numeroTxt(x.cliques)));
        rol.appendChild(r);
      });
      c.appendChild(rol);
      box.appendChild(c);
    });
    if (!unidades.length) box.appendChild(el('div', 'vazio', 'Nenhuma clínica nesta conta.'));
    box.appendChild(el('p', 'nota-fim', 'A Meta conta quantas mensagens de cada modelo foram enviadas, chegaram e foram lidas; ela não mostra o custo de cada modelo (o custo por tipo de mensagem está na aba «Custo do WhatsApp»). Os dias são os da Meta.'));
  }

  // ── aba: situação das fontes ──
  function desenharFontes(r){
    var box = limpar($('conteudo')), unidades = (r.dados && r.dados.unidades) || [];
    unidades.forEach(function(u){
      var c = cartao(u.nome, null);
      (u.fontes || []).forEach(function(f){
        var s = situacaoDaFonte(f), l = el('div', 'fonte');
        l.appendChild(el('b', null, nomeDaFonte(f.fonte))); l.appendChild(pill(s.rotulo, s.classe)); l.appendChild(el('p', null, s.texto));
        c.appendChild(l);
      });
      box.appendChild(c);
    });
    if (!unidades.length) box.appendChild(el('div', 'vazio', 'Nenhuma clínica nesta conta.'));
    box.appendChild(el('p', 'nota-fim', '«Funcionando» quer dizer ligado e com número recente da Meta. Isto não prova que o número bate com o do Gerenciador de Anúncios ou do WhatsApp Manager.'));
  }

  // ── aba: em breve (nenhum número aqui: ainda não existem na API) ──
  function desenharBreve(){
    var box = limpar($('conteudo')), grade = el('div', 'grade');
    [['Anúncios', 'Quanto foi investido, quantas pessoas viram, quantos cliques e quanto custou cada contato, por campanha e por anúncio.'],
     ['Instagram', 'Seguidores, alcance, interações e os posts que mais funcionaram.'],
     ['Do anúncio até a venda', 'Contatos, agendamentos, comparecimentos e vendas que vieram de cada campanha.']].forEach(function(x){
      var c = cartao(x[0], 'Em breve', 'off'); c.appendChild(el('p', 'nota', x[1])); grade.appendChild(c);
    });
    box.appendChild(grade);
    box.appendChild(el('p', 'nota-fim', 'Estes números ainda não estão nesta tela e por isso não aparece nenhum valor. Enquanto isso, o investimento e o retorno dos anúncios continuam nas telas «Marketing» e «Gestor», no menu «Hoje».'));
  }

  // ── o que carregar em cada aba ──
  function trataErro(e){
    if (e.tipo === 'sem-permissao') { $('corpo').hidden = true; esquecerCache(); aviso(e.message, 'erro'); return; }
    if (e.tipo === 'sessao') { S = null; esquecerCache(); $('corpo').hidden = true; aviso(e.message, 'erro'); pedirSessao(); return; }
    var c = limpar($('conteudo')); c.appendChild(el('div', 'faixa erro', e.message || 'Não consegui buscar os números agora.'));
  }
  async function mostrar(forcar){
    var minha = ++GERACAO, c = limpar($('conteudo'));
    desenharFiltro(null);
    $('btAtualizar').disabled = true;
    if (ABA === 'breve') { desenharBreve(); $('btAtualizar').disabled = false; return; }
    c.appendChild(el('div', 'vazio', 'Buscando os números…'));
    try {
      if (ABA === 'custos') {
        var a = await Promise.all([pegar('/api/v1/whatsapp/custos?periodo=' + PERIODO + '&comparar=anterior', forcar), pegar('/api/v1/fontes', forcar).catch(function(e){ if (e.tipo === 'sem-permissao' || e.tipo === 'sessao') throw e; return null; })]);
        if (minha !== GERACAO) return;
        desenharFiltro(a[0].d); desenharCustos(a[0].d, a[1] && a[1].d);
      } else if (ABA === 'modelos') {
        var m = await pegar('/api/v1/whatsapp/modelos?periodo=' + PERIODO, forcar);
        if (minha !== GERACAO) return;
        desenharFiltro(m.d); desenharModelos(m.d);
      } else {
        var f = await pegar('/api/v1/fontes', forcar);
        if (minha !== GERACAO) return;
        desenharFontes(f.d);
      }
    } catch (e) { if (minha === GERACAO) trataErro(e); }
    if (minha === GERACAO) $('btAtualizar').disabled = false;
  }
  $('btAtualizar').addEventListener('click', function(){ mostrar(true); });

  function entrar(){
    if (ABERTA) return; ABERTA = true;
    var p = lerGuardado('metricas:periodo'); if (p) PERIODOS.forEach(function(x){ if (x[0] === p) PERIODO = p; });
    aviso('');
    $('corpo').hidden = false;
    desenharAbas();
    mostrar(false);
  }
  window.addEventListener('message', function(ev){
    if (!origemDoCrm(ev.origin) || ev.source !== window.parent) return;
    var d = ev.data;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { return; } }
    if (!d || d.event !== 'funil-sessao') return;
    var novo = d.sessao && d.sessao.token ? d.sessao : null;
    S = novo;
    if (S && !ABERTA) entrar();
  });
  pedirSessao(); setTimeout(function(){ if (!S) pedirSessao(); }, 1500);
  setTimeout(function(){ if (!S) aviso('Abra esta tela pelo menu do CRM (Hoje › Métricas), já logada.', 'erro'); }, 6000);
})();
</script></body></html>`;

/** A página. `origemChatwoot` = a origem do Chatwoot (só ela fala com a página por postMessage). */
export function paginaDasMetricas(origemChatwoot: string): string {
  return comMetricasNaPagina(comContaNaPagina(PAGINA.split('__ORIGEM_CW__').join(`origemDoPai(${JSON.stringify(origemChatwoot)})`).split('__LOGO_DD__').join(LOGO_DD_PNG)));
}
