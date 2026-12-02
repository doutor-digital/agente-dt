/**
 * A tela «Métricas» do CRM (Chatwoot) — P8 da «API Doutor Digital de Métricas da Meta». SÓ para a gestão da conta (administradora ou gestor), no menu do CRM,
 * dentro de «Hoje», ao lado de «Marketing» e «Gestor». Ela só LÊ a API `/api/v1` (fontes, custo do WhatsApp, modelos, anúncios) e não fala com a Meta. A ÚNICA escrita é
 * a gestão escolher a conta de anúncios da clínica (aba «Anúncios», `POST /api/v1/anuncios/conta`; o servidor só aceita conta que o acesso da clínica enxerga).
 *
 * Como é servida e autenticada: igual às telas Tarefas/Agente/Robôs/Disparos (`/funil/<tela>`). A página em si não traz dado nenhum (é só a moldura); a
 * sessão chega do menu do Chatwoot por postMessage (`funil:pede-sessao` → `funil-sessao`, com checagem de origem), a conta vem do `?conta=N` do iframe
 * (só um PEDIDO: o servidor confere) e TODA chamada leva `X-CW-Token/Client/Uid`. Quem manda é a API: agente comum recebe 403 e a tela só mostra o aviso.
 *
 * Leve (o Rails do CRM sofreu com robôs em 27/11): ao abrir são 2 chamadas (custo com a série diária + fontes); modelos só quando a pessoa abre a aba;
 * cada resposta fica guardada 5 min neste navegador (por conta e por login) e «Atualizar» pede de novo. Nada de relógio que consulta sozinho.
 * Os gráficos são SVG desenhado à mão aqui mesmo (nenhuma biblioteca, nenhuma requisição extra).
 *
 * VISUAL (02/12): as cores e a fonte são as das telas Marketing/Gestor do CRM (Inter; fundo #f8f9fb, linha #e4e7ec, texto #1f2d3d, azul #1f93ff,
 * vermelho #d93036, verde #1f8a54), claro e escuro (o escuro segue o tema do Chatwoot que o menu manda, ou o do navegador). O que a Meta ainda não
 * entregou aparece HACHURADO (nunca como barra zero). As cores dos tipos de mensagem são a paleta categórica validada (ordem fixa por tipo).
 *
 * Todo texto que vem do servidor entra por textContent (nunca innerHTML). O JavaScript não usa crase nem `${`, nem `?.`, `??` ou lookbehind (iPhone antigo
 * derruba o script inteiro): a página é um String.raw e só `__ORIGEM_CW__` e `__LOGO_DD__` são trocados. Os textos e as contas ficam em `metricas-tela-js.ts`.
 */
import { LOGO_DD_PNG } from './marca-dd.js';
import { comContaNaPagina } from './conta-no-navegador.js';
import { comMetricasNaPagina } from './metricas-tela-js.js';
import { comAnunciosNaPagina } from './metricas-anuncios-tela.js';
import { comFunilNaPagina } from './metricas-funil-tela.js';
import { comInstagramNaPagina } from './metricas-tela-instagram.js';

const PAGINA = String.raw`<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Métricas · Doutor Digital</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
:root{--fundo:#f8f9fb;--painel:#fff;--linha:#e4e7ec;--txt:#1f2d3d;--fraco:#64748b;--azul:#1f93ff;--link:#1f73d6;--suave:#f1f4f8;--azul-suave:#eef6ff;--sombra:0 1px 2px rgba(16,24,40,.06),0 4px 14px rgba(16,24,40,.04);--serie:#257de0;--serie-forte:#1b64be;
--sobe:#d93036;--sobe-txt:#b42318;--sobe-bg:#fdecec;--cai:#1f8a54;--cai-txt:#176b43;--cai-bg:#e7f6ee;--aviso:#c27803;--aviso-txt:#8f5300;--aviso-bg:#fff4dc;
--c1:#257de0;--c2:#f47230;--c3:#00b894;--c4:#f2a600;--c5:#ee7fac;--i1:#fff;--i2:#191919;--i3:#191919;--i4:#191919;--i5:#191919;
--f:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Oxygen-Sans,Ubuntu,Cantarell,"Helvetica Neue",sans-serif}
:root[data-tema=escuro]{color-scheme:dark;--fundo:#11151c;--painel:#1a202a;--linha:#2a323f;--txt:#e8edf4;--fraco:#97a3b6;--azul:#4aa8ff;--link:#6cb6ff;--suave:#212936;--azul-suave:#152538;--sombra:0 1px 2px rgba(0,0,0,.4),0 6px 18px rgba(0,0,0,.28);--serie:#338ced;--serie-forte:#6cb6ff;
--sobe:#ff6b72;--sobe-txt:#ff9a9e;--sobe-bg:#3a1a1e;--cai:#3ecf8e;--cai-txt:#6fdca4;--cai-bg:#14301f;--aviso:#ffca16;--aviso-txt:#ffd666;--aviso-bg:#3a2e10;
--c1:#338ced;--c2:#e76624;--c3:#00a888;--c4:#d28e05;--c5:#e24d8b;--i1:#191919}
@media (prefers-color-scheme:dark){:root:not([data-tema=claro]){color-scheme:dark;--fundo:#11151c;--painel:#1a202a;--linha:#2a323f;--txt:#e8edf4;--fraco:#97a3b6;--azul:#4aa8ff;--link:#6cb6ff;--suave:#212936;--azul-suave:#152538;--sombra:0 1px 2px rgba(0,0,0,.4),0 6px 18px rgba(0,0,0,.28);--serie:#338ced;--serie-forte:#6cb6ff;
--sobe:#ff6b72;--sobe-txt:#ff9a9e;--sobe-bg:#3a1a1e;--cai:#3ecf8e;--cai-txt:#6fdca4;--cai-bg:#14301f;--aviso:#ffca16;--aviso-txt:#ffd666;--aviso-bg:#3a2e10;
--c1:#338ced;--c2:#e76624;--c3:#00a888;--c4:#d28e05;--c5:#e24d8b;--i1:#191919}}
*{box-sizing:border-box}[hidden]{display:none!important}
html{min-height:100%;-webkit-text-size-adjust:100%}
body{margin:0;background:var(--fundo);color:var(--txt);font:14px/1.45 var(--f);min-height:100%;padding:16px max(16px,env(safe-area-inset-right,0px)) 40px max(16px,env(safe-area-inset-left,0px));overflow-x:hidden}
button{font:inherit;color:inherit}
:focus-visible{outline:2px solid var(--link);outline-offset:2px}
svg{display:block;max-width:100%}
.app{max-width:1040px;margin:0 auto;min-width:0}
.marca{display:flex;gap:14px 24px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:16px 18px;margin-bottom:14px;border:1px solid var(--linha);border-radius:16px;background:linear-gradient(120deg,var(--azul-suave),var(--painel) 62%);box-shadow:var(--sombra)}
.marca-id{display:flex;gap:14px;align-items:center;min-width:0}
.logo{width:40px;height:40px;flex:none;border-radius:11px;background:var(--painel);padding:5px;border:1px solid var(--linha)}
.marca h1{margin:0;font-size:22px;line-height:1.15;font-weight:700;letter-spacing:-.02em}
.marca p{margin:3px 0 0;color:var(--fraco);font-size:13px}
.so-gestao{display:inline-flex;gap:5px;align-items:center;margin-top:7px;padding:2px 9px 2px 7px;border-radius:999px;background:var(--suave);color:var(--fraco);font-size:11.5px;font-weight:600}
.per{text-align:right;min-width:0}
.per-rot{display:block;font-size:11.5px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--fraco)}
.per strong{display:block;font-size:26px;line-height:1.15;font-weight:700;letter-spacing:-.025em;margin-top:2px}
.per span.sub{display:block;font-size:12.5px;color:var(--fraco);margin-top:2px}
.barra{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:12px}
.seg{display:inline-flex;gap:2px;padding:3px;border-radius:11px;background:var(--suave);border:1px solid var(--linha);max-width:100%}
.seg-bt{appearance:none;border:0;background:transparent;color:var(--fraco);border-radius:8px;padding:7px 13px;min-height:36px;font-weight:600;font-size:13.5px;cursor:pointer;display:inline-flex;gap:6px;align-items:center;justify-content:center;text-align:center;transition:background .15s,color .15s}
.seg-bt:hover{color:var(--txt)}
.seg-bt[aria-pressed=true]{background:var(--painel);color:var(--link);box-shadow:0 1px 2px rgba(16,24,40,.12),0 0 0 1px var(--linha)}
.abas{flex:0 1 auto}
.bt{appearance:none;margin-left:auto;display:inline-flex;gap:7px;align-items:center;justify-content:center;border:1px solid var(--linha);background:var(--painel);color:var(--txt);border-radius:10px;padding:0 14px;min-height:38px;font-weight:600;font-size:13.5px;cursor:pointer;box-shadow:var(--sombra)}
.bt:hover:not(:disabled){border-color:var(--azul)}
.bt:disabled{opacity:.55;cursor:default}
.bt svg{width:15px;height:15px}
.filtro{display:flex;gap:8px 14px;align-items:center;flex-wrap:wrap;margin-bottom:16px}
.filtro .rot{font-size:12.5px;font-weight:600;color:var(--fraco)}
.faixa{margin:0 0 12px;padding:12px 14px;border:1px solid var(--linha);border-left-width:5px;border-radius:12px;background:var(--painel);font-size:13.5px;display:flex;gap:9px;align-items:flex-start}
.faixa svg{flex:none;width:18px;height:18px;margin-top:1px}
.faixa.erro{border-color:var(--sobe);color:var(--sobe-txt)}
.grade-kpi{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));gap:14px;margin-bottom:14px}
.painel{background:var(--painel);border:1px solid var(--linha);border-radius:16px;padding:18px;box-shadow:var(--sombra);min-width:0;margin-bottom:14px}
.grade-kpi .painel{margin-bottom:0}
.kpi-topo{display:flex;gap:8px 10px;align-items:center;flex-wrap:wrap}
.moeda{display:inline-flex;align-items:center;justify-content:center;padding:3px 9px;border-radius:7px;background:var(--azul-suave);color:var(--link);font-size:11.5px;font-weight:700;letter-spacing:.04em}
.kpi-rot{font-size:13px;font-weight:600;color:var(--fraco)}
.kpi-valor{display:flex;gap:6px 12px;align-items:center;flex-wrap:wrap;margin:8px 0 2px}
.kpi-valor b{font-size:36px;line-height:1.1;font-weight:700;letter-spacing:-.03em;overflow-wrap:anywhere}
.delta{display:inline-flex;gap:5px;align-items:center;padding:3px 9px;border-radius:999px;font-size:12.5px;font-weight:700;white-space:nowrap;background:var(--suave);color:var(--fraco)}
.delta i{font-style:normal;font-size:10px}
.delta.sobe{background:var(--sobe-bg);color:var(--sobe-txt)}
.delta.cai{background:var(--cai-bg);color:var(--cai-txt)}
.kpi-sub{margin:0;color:var(--fraco);font-size:13px}
.kpi-sub b{color:var(--txt);font-weight:600}
.info{display:flex;gap:7px;align-items:flex-start;margin:10px 0 0;color:var(--fraco);font-size:12.5px;line-height:1.4}
.info svg{flex:none;width:14px;height:14px;margin-top:1px}
.info.leve{opacity:.9}
.info.aten{color:var(--aviso-txt)}
.graf{position:relative;margin-top:14px}
.graf svg{overflow:visible}
.gr{stroke:var(--linha);stroke-width:1}
.eixo{fill:var(--fraco);font:500 11px var(--f);font-variant-numeric:tabular-nums}
.bar{fill:var(--serie)}
.bar.parcial{fill-opacity:.5;stroke:var(--serie);stroke-width:1.5;stroke-dasharray:3 2}
.bar.on{fill:var(--serie-forte)}
.pend{fill:url(#hach);stroke:var(--fraco);stroke-opacity:.55;stroke-width:1;stroke-dasharray:3 3}
.hl{stroke:var(--fraco);stroke-width:1.3;opacity:.6}
.hit{fill:transparent;cursor:default;outline:none}
.hit:focus-visible{stroke:var(--link);stroke-width:2;rx:4}
.dica-g{position:absolute;z-index:3;transform:translate(-50%,-100%);pointer-events:none;background:var(--txt);color:var(--painel);border-radius:9px;padding:7px 10px;font-size:12.5px;line-height:1.35;white-space:nowrap;box-shadow:0 4px 14px rgba(0,0,0,.25)}
.dica-g b{display:block;font-weight:700}
.chave{display:flex;gap:6px 16px;flex-wrap:wrap;margin-top:8px;font-size:12px;color:var(--fraco);align-items:center}
.chave span{display:inline-flex;gap:6px;align-items:center}
.chave svg{width:12px;height:12px}
.chave .sw{width:12px;height:12px;border-radius:3px;background:var(--serie)}
details.tab{margin-top:10px;font-size:12.5px}
details.tab summary{cursor:pointer;color:var(--link);font-weight:600;padding:2px 0}
details.tab .linhas-t{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:2px 16px;margin-top:6px}
details.tab .linhas-t div{display:flex;justify-content:space-between;gap:8px;padding:3px 0;border-bottom:1px solid var(--linha);font-variant-numeric:tabular-nums}
.clinica-topo{display:flex;gap:8px 12px;align-items:center;flex-wrap:wrap}
.clinica-topo h2{margin:0;font-size:17px;font-weight:700;letter-spacing:-.01em;overflow-wrap:anywhere}
.clinica-topo .moeda,.clinica-topo .selo{margin-left:auto}
.trio{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));margin-top:14px;border:1px solid var(--linha);border-radius:12px;background:var(--fundo)}
.trio .st{padding:11px 14px;min-width:0;display:grid;gap:2px;align-content:start}
.trio .st+.st{border-left:1px solid var(--linha)}
.trio .st span{font-size:12px;color:var(--fraco)}
.trio .st b{font-size:19px;font-weight:700;letter-spacing:-.015em;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.trio .st .delta{margin-top:3px;justify-self:start;font-size:11.5px;padding:2px 8px}
.sec-t{margin:18px 0 8px;font-size:13px;font-weight:700;color:var(--txt)}
.pilha{display:flex;gap:2px;height:28px}
.fatia{border-radius:4px;display:flex;align-items:center;padding:0 7px;font-size:12px;font-weight:700;min-width:3px;white-space:nowrap}
.fatia.c1{background:var(--c1);color:var(--i1)}.fatia.c2{background:var(--c2);color:var(--i2)}.fatia.c3{background:var(--c3);color:var(--i3)}.fatia.c4{background:var(--c4);color:var(--i4)}.fatia.c5{background:var(--c5);color:var(--i5)}
.leg{display:grid;margin-top:8px}
.leg .l{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:2px 14px;align-items:center;padding:7px 0;border-bottom:1px solid var(--linha);font-size:13.5px}
.leg .l:last-child{border-bottom:0}
.leg .nm{display:flex;gap:8px;align-items:center;min-width:0}
.leg .nm i{width:10px;height:10px;border-radius:3px;flex:none}
.leg .nm i.c1{background:var(--c1)}.leg .nm i.c2{background:var(--c2)}.leg .nm i.c3{background:var(--c3)}.leg .nm i.c4{background:var(--c4)}.leg .nm i.c5{background:var(--c5)}
.leg .v{text-align:right;font-variant-numeric:tabular-nums}
.leg .v.f{font-weight:700;min-width:84px}
.leg .v.m{color:var(--fraco);font-size:12.5px;min-width:60px}
.leg .cab{font-size:11.5px;font-weight:600;color:var(--fraco);padding:2px 0 6px}
.leg .cab .nm{color:var(--fraco)}
.selo{display:inline-flex;gap:6px;align-items:center;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:700;white-space:nowrap;background:var(--suave);color:var(--fraco)}
.selo::before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor}
.selo.vivo{background:var(--cai-bg);color:var(--cai-txt)}
.selo.seco{background:var(--aviso-bg);color:var(--aviso-txt)}
.selo.ruim{background:var(--sobe-bg);color:var(--sobe-txt)}
.vazio-i{display:flex;gap:14px;align-items:center;margin-top:12px;padding:14px;border-radius:12px;background:var(--fundo);border:1px dashed var(--linha);color:var(--fraco);font-size:13.5px}
.vazio-i .ic{flex:none;width:46px;height:46px;border-radius:50%;display:grid;place-items:center;background:var(--suave);color:var(--fraco)}
.vazio-i .ic svg{width:22px;height:22px}
.vazio-i.seco{border-color:var(--aviso);color:var(--aviso-txt)}
.vazio-i.seco .ic{background:var(--aviso-bg);color:var(--aviso-txt)}
.vazio-i.ruim .ic{background:var(--sobe-bg);color:var(--sobe-txt)}
.mod{padding:11px 0;border-bottom:1px solid var(--linha)}
.mod:last-child{border-bottom:0}
.mod-n{display:flex;gap:10px;justify-content:space-between;align-items:baseline;flex-wrap:wrap}
.mod-n b{font-weight:600;overflow-wrap:anywhere;min-width:0}
.mod-n span{color:var(--fraco);font-size:12.5px;font-variant-numeric:tabular-nums}
.funil{position:relative;height:8px;border-radius:999px;background:var(--suave);margin:7px 0 5px;overflow:hidden}
.funil i{position:absolute;left:0;top:0;bottom:0;border-radius:999px}
.funil i.e{background:var(--serie);opacity:.38}
.funil i.l{background:var(--serie)}
.mod-d{display:flex;gap:4px 16px;flex-wrap:wrap;font-size:12.5px;color:var(--fraco);font-variant-numeric:tabular-nums}
.mod-d b{color:var(--txt);font-weight:600}
.fonte{display:grid;grid-template-columns:36px minmax(0,1fr) auto;gap:2px 12px;align-items:start;padding:12px 0;border-top:1px solid var(--linha)}
.fonte:first-of-type{border-top:0}
.fonte .ic{width:36px;height:36px;border-radius:10px;display:grid;place-items:center;background:var(--suave);color:var(--fraco)}
.fonte .ic svg{width:18px;height:18px}
.fonte .ic.vivo{background:var(--cai-bg);color:var(--cai-txt)}.fonte .ic.seco{background:var(--aviso-bg);color:var(--aviso-txt)}.fonte .ic.ruim{background:var(--sobe-bg);color:var(--sobe-txt)}
.fonte b{font-weight:600;display:block}
.fonte p{margin:2px 0 0;color:var(--fraco);font-size:13px;overflow-wrap:anywhere}
.nota-fim{margin:14px 2px 0;color:var(--fraco);font-size:12.5px}
.sk{display:grid;gap:14px}
.sk div{height:150px;border-radius:16px;background:linear-gradient(100deg,var(--suave) 30%,var(--painel) 50%,var(--suave) 70%);background-size:300% 100%;animation:brilho 1.4s linear infinite;border:1px solid var(--linha)}
@keyframes brilho{from{background-position:100% 0}to{background-position:0 0}}
@keyframes sobe-b{from{transform:scaleY(0)}to{transform:scaleY(1)}}
.bar,.pend{transform-box:fill-box;transform-origin:bottom;animation:sobe-b .45s ease-out both}
@media (prefers-reduced-motion:reduce){.bar,.pend,.sk div{animation:none}.seg-bt{transition:none}}
@media (max-width:640px){
  body{padding-left:max(12px,env(safe-area-inset-left,0px));padding-right:max(12px,env(safe-area-inset-right,0px))}
  .marca{padding:14px}.per{text-align:left;width:100%}.per strong{font-size:23px}
  .abas{display:grid;grid-template-columns:1fr 1fr;width:100%}
  .bt{margin-left:0;width:100%}
  .filtro .seg{width:100%;display:grid;grid-template-columns:1fr 1fr}
  .kpi-valor b{font-size:31px}
  .painel{padding:14px}
  .trio .st{padding:9px 10px}.trio .st b{font-size:16px}
  .grade-kpi{grid-template-columns:minmax(0,1fr)}
  .leg .l{grid-template-columns:minmax(0,1fr) auto}.leg .v.m{display:none}.leg .cab .v.m{display:none}
}
/*__ANUNCIOS_CSS__*/
/*__FUNIL_CSS__*/
</style></head><body>
<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs><pattern id="hach" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line class="hl" x1="0" y1="0" x2="0" y2="6"/></pattern></defs></svg>
<div class="app">
<header class="marca">
  <div class="marca-id"><img class="logo" src="__LOGO_DD__" alt="Doutor Digital" width="40" height="40">
    <div><h1>Métricas</h1><p>Custo do WhatsApp, modelos, anúncios, Instagram e fontes da Meta</p>
      <span class="so-gestao"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>Só a gestão da clínica vê esta tela</span></div></div>
  <div class="per" id="periodoBox" hidden><span class="per-rot">Período</span><strong id="periodoTitulo"></strong><span class="sub" id="periodoSub"></span></div>
</header>
<div id="avisos"></div>
<div id="corpo" hidden>
  <div class="barra">
    <div class="seg abas" id="abas" role="group" aria-label="O que ver"></div>
    <button class="bt" type="button" id="btAtualizar"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>Atualizar</button>
  </div>
  <div class="filtro" id="filtro" hidden></div>
  <div id="conteudo"></div>
</div>
</div>
<script>
(function(){
  var CW = __ORIGEM_CW__, S = null, ABA = 'custos', PERIODO = '7d', GERACAO = 0, ABERTA = false;
  var $ = function(id){ return document.getElementById(id); };
  function el(tag, cls, txt){ var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function limpar(n){ while (n.firstChild) n.removeChild(n.firstChild); return n; }
  function guardar(k, v){ try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
  function lerGuardado(k){ try { return localStorage.getItem(k); } catch (e) { return null; } }

  /*__CONTA_JS__*/
  /*__METRICAS_JS__*/
  /*__ANUNCIOS_JS__*/
  /*__FUNIL_JS__*/
  /*__METRICAS_INSTAGRAM_JS__*/

  // ── ícones (traço, no estilo do menu do CRM) e SVG à mão ──
  var NS = 'http://www.w3.org/2000/svg';
  function sv(tag, attrs, pai){ var e = document.createElementNS(NS, tag); for (var k in attrs) { if (Object.prototype.hasOwnProperty.call(attrs, k)) e.setAttribute(k, attrs[k]); } if (pai) pai.appendChild(e); return e; }
  var ICONES = {
    info: [['circle', { cx: 12, cy: 12, r: 10 }], ['path', { d: 'M12 16v-4' }], ['path', { d: 'M12 8h.01' }]],
    ok: [['circle', { cx: 12, cy: 12, r: 10 }], ['path', { d: 'm9 12 2 2 4-4' }]],
    alerta: [['path', { d: 'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3' }], ['path', { d: 'M12 9v4' }], ['path', { d: 'M12 17h.01' }]],
    ligar: [['path', { d: 'M12 22v-5' }], ['path', { d: 'M9 8V2' }], ['path', { d: 'M15 8V2' }], ['path', { d: 'M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z' }]],
    relogio: [['circle', { cx: 12, cy: 12, r: 10 }], ['path', { d: 'M12 6v6l4 2' }]],
    barras: [['path', { d: 'M3 3v16a2 2 0 0 0 2 2h16' }], ['path', { d: 'M18 17V9' }], ['path', { d: 'M13 17V5' }], ['path', { d: 'M8 17v-3' }]],
    camera: [['rect', { x: 2, y: 2, width: 20, height: 20, rx: 5 }], ['circle', { cx: 12, cy: 12, r: 4 }], ['path', { d: 'M17.5 6.5h.01' }]],
    funil: [['path', { d: 'M10 20a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341L21.74 4.67A1 1 0 0 0 21 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14z' }]],
    zap: [['path', { d: 'M7.9 20A9 9 0 1 0 4 16.1L2 22Z' }]],
    modelo: [['path', { d: 'M7.9 20A9 9 0 1 0 4 16.1L2 22Z' }], ['path', { d: 'M8 12h8' }], ['path', { d: 'M8 8h5' }]]
  };
  function icone(nome){
    var s = sv('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
    (ICONES[nome] || []).forEach(function(x){ sv(x[0], x[1], s); });
    return s;
  }
  // a classe do selo (vivo|seco|off|ruim) → o ícone que acompanha (o estado nunca é só cor)
  var ICONE_DO_ESTADO = { vivo: 'ok', seco: 'alerta', off: 'ligar', ruim: 'alerta' };

  // ── servidor: só GET, com o login do Chatwoot de quem está usando ──
  // MEMÓRIA (5 min, só desta abertura da tela): é o que evita chamada ao trocar de aba e de período. O que fica no sessionStorage NUNCA vale como resposta:
  // serve só para pintar a tela na hora enquanto a API é consultada de novo (se a pessoa perdeu o acesso, a API diz 403 e a tela some).
  var VALE_MS = 300000, CACHE = {}, PEDINDO = {}, SESSAO_RUIM = null, TENTATIVAS_DE_SESSAO = 0;
  function cab(){ var h = {}; if (S) { h['X-CW-Token'] = S.token; h['X-CW-Client'] = S.client; h['X-CW-Uid'] = S.uid; } return h; }
  function pedirSessao(){ try { window.parent.postMessage({ event: 'funil:pede-sessao' }, CW); } catch (e) {} }
  function chaveDoCache(caminho){ return 'metricas:' + CONTA_Q + ':' + (S ? S.uid : '') + ':' + caminho; }
  function naMemoria(caminho){ var h = CACHE[chaveDoCache(caminho)]; return h && typeof h.t === 'number' && Date.now() - h.t < VALE_MS ? h : null; }
  function guardadoDe(caminho){
    var k = chaveDoCache(caminho), h = null;
    try { var v = sessionStorage.getItem(k); if (v) h = JSON.parse(v); } catch (e) { h = null; }
    return h && h.d && typeof h.d === 'object' ? h : null;
  }
  function guardarCache(k, d){ var h = { t: Date.now(), d: d }; CACHE[k] = h; try { sessionStorage.setItem(k, JSON.stringify(h)); } catch (e) {} }
  function esquecerCache(){ CACHE = {}; try { var k = []; for (var i = 0; i < sessionStorage.length; i++) { var n = sessionStorage.key(i); if (n && n.indexOf('metricas:') === 0) k.push(n); } k.forEach(function(n){ sessionStorage.removeItem(n); }); } catch (e) {} }
  function erroDe(status, corpo, semResposta){
    var m = semResposta ? { tipo: 'tente', texto: 'Sem resposta do servidor (a conexão caiu ou demorou demais). Toque em «Atualizar».' } : mensagemDoErro(status, corpo);
    var er = new Error(m.texto); er.tipo = m.tipo; er.status = status; return er;
  }
  // devolve { d: o JSON, t: quando foi lido } — da memória se for recente e ninguém pediu «Atualizar». Resposta 200 que não é JSON NÃO vira dado nem entra em cache.
  function pegar(caminho, forcar){
    var k = chaveDoCache(caminho);
    if (!forcar) { var h = naMemoria(caminho); if (h) return Promise.resolve(h); }
    if (PEDINDO[k]) return PEDINDO[k];
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null, corte = ctl ? setTimeout(function(){ ctl.abort(); }, 25000) : null;
    var p = fetch(comConta(caminho), { method: 'GET', headers: cab(), signal: ctl ? ctl.signal : undefined }).then(function(r){
      return r.json().then(function(j){ return { ok: true, j: j }; }, function(){ return { ok: false, j: null }; }).then(function(x){
        if (!r.ok) throw erroDe(r.status, x.j, false);
        if (!x.ok || !x.j || typeof x.j !== 'object' || Array.isArray(x.j)) throw erroDe(r.status, { formato: true }, false);
        guardarCache(k, x.j);
        return CACHE[k];
      });
    }, function(){ throw erroDe(0, null, true); }).then(function(x){ if (corte) clearTimeout(corte); delete PEDINDO[k]; return x; }, function(e){ if (corte) clearTimeout(corte); delete PEDINDO[k]; throw e; });
    PEDINDO[k] = p;
    return p;
  }

  // ── avisos, tema, cabeçalho ──
  function aviso(txt, tipo){ var a = limpar($('avisos')); if (txt) { var f = el('div', 'faixa' + (tipo ? ' ' + tipo : '')); f.appendChild(icone(tipo === 'erro' ? 'alerta' : 'info')); f.appendChild(el('span', null, txt)); a.appendChild(f); } }
  function aplicarTema(t){ try { if (document.documentElement && (t === 'escuro' || t === 'claro')) document.documentElement.setAttribute('data-tema', t); } catch (e) {} }
  function cabecalho(periodo, anterior){
    var box = $('periodoBox'); box.hidden = !periodo || !periodo.de;
    if (box.hidden) return;
    $('periodoTitulo').textContent = periodoTxt(periodo);
    $('periodoSub').textContent = anterior ? 'comparado com ' + periodoTxt(anterior) : '';
  }

  // ── gráficos: lista de funções que desenham (cada uma limpa o seu quadro e usa a largura dele), refeitas ao girar o celular ──
  var GRAFICOS = [], tResize = null;
  function desenharGraficos(){ GRAFICOS.forEach(function(f){ try { f(); } catch (e) {} }); }
  window.addEventListener('resize', function(){ clearTimeout(tResize); tResize = setTimeout(desenharGraficos, 150); });
  function topoArredondado(x, y, w, h){
    var r = Math.min(4, w / 2, h);
    return 'M' + x + ' ' + (y + h) + 'L' + x + ' ' + (y + r) + 'Q' + x + ' ' + y + ' ' + (x + r) + ' ' + y + 'L' + (x + w - r) + ' ' + y + 'Q' + (x + w) + ' ' + y + ' ' + (x + w) + ' ' + (y + r) + 'L' + (x + w) + ' ' + (y + h) + 'Z';
  }
  function textoDoDia(p, moeda){
    var dia = diaSemana(p.data) + ', ' + diaCurto(p.data);
    if (p.estado === 'pendente') return { dia: dia, valor: p.motivo === 'antes' ? 'sem dados antes de ' + diaCurto(p.antesDe) : 'ainda não chegou da Meta' };
    var v = dinheiroTxt({ valor: p.valor, moeda: moeda }) + (p.extra ? ' · ' + p.extra : '');
    return { dia: dia, valor: p.estado === 'parcial' ? v + ' (só parte das clínicas chegou)' : v };
  }
  // O custo por dia, UMA moeda. Barra cheia = dia que chegou; hachurado = dia que a Meta ainda não entregou (NUNCA uma barra zero). rotulo: o que o gráfico mede (para quem lê com leitor de tela).
  function graficoDiario(cont, serie, moeda, rotulo){
    limpar(cont);
    var n = serie.length; if (!n) return;
    var W = Math.max(240, cont.clientWidth || 320), H = 178, mt = 10, mb = 26, mr = 4, i, max = 0;
    for (i = 0; i < n; i++) { if (serie[i].valor != null && serie[i].valor > max) max = serie[i].valor; }
    var esc = escalaDoGrafico(max), ml = 30;
    esc.marcas.forEach(function(v){ ml = Math.max(ml, marcaTxt(v, moeda, esc.topo).length * 6.6 + 12); });
    var ch = H - mt - mb, svg = sv('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': (rotulo || 'Custo por dia') + ' em ' + moedaNome(moeda) + ', de ' + diaCurto(serie[0].data) + ' a ' + diaCurto(serie[n - 1].data) }, cont);
    esc.marcas.forEach(function(v){
      var y = mt + ch - (v / esc.topo) * ch;
      sv('line', { x1: ml, x2: W - mr, y1: y, y2: y, 'class': 'gr' }, svg);
      sv('text', { x: ml - 8, y: y + 4, 'text-anchor': 'end', 'class': 'eixo' }, svg).textContent = marcaTxt(v, moeda, esc.topo);
    });
    var slot = (W - ml - mr) / n, bw = Math.min(24, Math.max(4, slot * 0.7)), cada = Math.max(1, Math.ceil(n / Math.max(1, Math.floor((W - ml) / 46))));
    var dica = el('div', 'dica-g'); dica.hidden = true;
    var barras = [];
    function mostrar(k, topoY){
      var t = textoDoDia(serie[k], moeda); limpar(dica); dica.appendChild(el('b', null, t.dia)); dica.appendChild(el('span', null, t.valor));
      dica.hidden = false; dica.style.left = Math.max(70, Math.min(W - 70, ml + k * slot + slot / 2)) + 'px'; dica.style.top = (topoY - 6) + 'px';
      for (var b = 0; b < barras.length; b++) { if (barras[b]) barras[b].setAttribute('class', barras[b].getAttribute('class').replace(' on', '') + (b === k ? ' on' : '')); }
    }
    function esconder(){ dica.hidden = true; for (var b = 0; b < barras.length; b++) { if (barras[b]) barras[b].setAttribute('class', barras[b].getAttribute('class').replace(' on', '')); } }
    for (i = 0; i < n; i++) {
      (function(k){
        var p = serie[k], x = ml + k * slot + (slot - bw) / 2, y = mt, h = 0, marca = null;
        if (p.estado === 'pendente') { h = ch; marca = sv('rect', { x: x, y: mt, width: bw, height: ch, rx: 4, 'class': 'pend' }, svg); }
        else {
          h = p.valor > 0 ? Math.max(3, (p.valor / esc.topo) * ch) : 0; y = mt + ch - h;
          if (h > 0) marca = sv('path', { d: topoArredondado(x, y, bw, h), 'class': 'bar' + (p.estado === 'parcial' ? ' parcial' : '') }, svg);
        }
        barras[k] = marca && p.estado !== 'pendente' ? marca : null;
        if (k % cada === 0 || k === n - 1 && (n - 1) % cada >= cada / 2) sv('text', { x: ml + k * slot + slot / 2, y: H - 7, 'text-anchor': 'middle', 'class': 'eixo' }, svg).textContent = diaCurto(p.data);
        var t = textoDoDia(p, moeda), hit = sv('rect', { x: ml + k * slot, y: mt, width: slot, height: ch, 'class': 'hit', tabindex: '0', role: 'img', 'aria-label': t.dia + ': ' + t.valor }, svg);
        var topo = p.estado === 'pendente' ? mt + 14 : y;
        hit.addEventListener('mouseenter', function(){ mostrar(k, topo); }); hit.addEventListener('focus', function(){ mostrar(k, topo); }); hit.addEventListener('click', function(){ mostrar(k, topo); });
        hit.addEventListener('mouseleave', esconder); hit.addEventListener('blur', esconder);
      })(i);
    }
    cont.appendChild(dica);
  }
  // a chave do gráfico (o que é cheio e o que é hachurado) e a tabela dia a dia (a mesma informação, para quem não enxerga o gráfico)
  function chaveDoGrafico(serie){
    var c = el('div', 'chave'), a = el('span'); a.appendChild(el('i', 'sw')); a.appendChild(el('span', null, 'Custo do dia')); c.appendChild(a);
    var depois = false, antes = null; serie.forEach(function(p){ if (p.estado === 'pendente' && p.motivo === 'antes') { if (!antes || (p.antesDe && p.antesDe < antes)) antes = p.antesDe || antes; } else if (p.estado !== 'ok') depois = true; });
    function hachurado(txt){ var b = el('span'), s = sv('svg', { viewBox: '0 0 12 12', 'aria-hidden': 'true' }); sv('rect', { x: 0.5, y: 0.5, width: 11, height: 11, rx: 3, 'class': 'pend', style: 'animation:none' }, s); b.appendChild(s); b.appendChild(el('span', null, txt)); c.appendChild(b); }
    if (depois) hachurado('Ainda não chegou da Meta (não é zero)');
    if (antes) hachurado('Sem dados antes de ' + diaCurto(antes) + ' (a clínica ainda não era lida)');
    return c;
  }
  function tabelaDoGrafico(serie, moeda){
    var d = el('details', 'tab'); d.appendChild(el('summary', null, 'Ver os números dia a dia'));
    var l = el('div', 'linhas-t');
    serie.forEach(function(p){ var r = el('div'); r.appendChild(el('span', null, diaSemana(p.data) + ' ' + diaCurto(p.data))); r.appendChild(el('b', null, p.estado === 'pendente' ? (p.motivo === 'antes' ? 'sem dados' : 'ainda não chegou') : dinheiroTxt({ valor: p.valor, moeda: moeda }))); l.appendChild(r); });
    d.appendChild(l); return d;
  }

  // ── blocos de tela ──
  function selo(txt, classe){ return el('span', 'selo ' + (classe || ''), txt); }
  function delta(p){ var v = variacaoCurta(p), d = el('span', 'delta ' + v.classe); d.appendChild(el('i', null, v.seta)); d.appendChild(el('span', null, v.txt)); d.title = v.txt + ' em relação ao período anterior'; return d; }
  function info(txt, classe){ var i = el('p', 'info' + (classe ? ' ' + classe : '')); i.appendChild(icone(classe === 'aten' ? 'alerta' : 'info')); i.appendChild(el('span', null, txt)); return i; }
  function trioDe(itens){ var t = el('div', 'trio'); itens.forEach(function(x){ var s = el('div', 'st'); s.appendChild(el('span', null, x[0])); s.appendChild(el('b', null, x[1])); if (x[2]) s.appendChild(x[2]); t.appendChild(s); }); return t; }
  function vazioComIcone(nomeIcone, txt, classe){ var v = el('div', 'vazio-i' + (classe ? ' ' + classe : '')), ic = el('span', 'ic'); ic.appendChild(icone(nomeIcone)); v.appendChild(ic); v.appendChild(el('span', null, txt)); return v; }
  function cap(t){ return t ? t.charAt(0).toUpperCase() + t.slice(1) : t; }

  var PERIODOS = [['7d', 'Últimos 7 dias'], ['15d', 'Últimos 15 dias'], ['mes', 'Este mês'], ['mes_anterior', 'Mês passado']];
  function desenharFiltro(){
    var f = limpar($('filtro')); f.hidden = !(ABA === 'custos' || ABA === 'modelos' || ABA === 'anuncios' || ABA === 'funil' || ABA === 'instagram'); if (f.hidden) return;
    f.appendChild(el('span', 'rot', 'Período'));
    var s = el('div', 'seg'); s.setAttribute('role', 'group'); s.setAttribute('aria-label', 'Período');
    PERIODOS.forEach(function(p){
      var b = el('button', 'seg-bt', p[1]); b.type = 'button'; b.setAttribute('aria-pressed', PERIODO === p[0] ? 'true' : 'false');
      b.onclick = function(){ if (PERIODO === p[0]) return; PERIODO = p[0]; guardar('metricas:periodo', PERIODO); mostrar(false); };
      s.appendChild(b);
    });
    f.appendChild(s);
  }
  var ABAS = [['custos', 'Custo do WhatsApp'], ['modelos', 'Modelos de mensagem'], ['anuncios', 'Anúncios'], ['funil', 'Do anúncio até a venda'], ['instagram', 'Instagram'], ['fontes', 'Situação das fontes']];
  function desenharAbas(){
    var a = limpar($('abas'));
    ABAS.forEach(function(x){
      var b = el('button', 'seg-bt', x[1]); b.type = 'button'; b.setAttribute('aria-pressed', ABA === x[0] ? 'true' : 'false');
      b.onclick = function(){ if (ABA === x[0]) return; ABA = x[0]; desenharAbas(); mostrar(false); };
      a.appendChild(b);
    });
  }

  // ── aba: custo do WhatsApp ──
  // o cartão grande de UMA moeda: total, mensagens, custo médio, a variação e o gráfico diário
  function desenharTotalDaMoeda(c, t, box){
    var unidades = c.dados.unidades || [], k = el('div', 'painel'), top = el('div', 'kpi-topo');
    top.appendChild(el('span', 'moeda', String(t.moeda).toUpperCase())); top.appendChild(el('span', 'kpi-rot', 'Total em ' + moedaNome(t.moeda))); k.appendChild(top);
    var v = variacaoDaMoeda(unidades, t.moeda), val = el('div', 'kpi-valor');
    val.appendChild(el('b', null, dinheiroTxt(t.custo)));
    if (v.pct !== null) val.appendChild(delta(v.pct));
    k.appendChild(val);
    var sub = el('p', 'kpi-sub');
    if (t.volume == null) sub.textContent = 'Sem mensagens contadas ainda';
    else {
      var med = t.custo && t.volume > 0 ? dinheiroTxt({ valor: t.custo.valor / t.volume, moeda: t.moeda }, 4) : null;
      sub.appendChild(el('b', null, numeroTxt(t.volume) + ' mensagens'));
      sub.appendChild(el('span', null, ' · ' + (med ? med + ' por mensagem · ' : '') + t.unidades + (t.unidades === 1 ? ' clínica' : ' clínicas')));
    }
    k.appendChild(sub);
    if (v.pct !== null) k.appendChild(el('p', 'kpi-sub', 'O custo ' + variacaoTxt(v.pct) + (v.inteira ? '.' : ' (só os dias que já chegaram nos dois períodos).')));
    var av = avisoDaMoeda(unidades, t.moeda, c.periodo);
    if (av) k.appendChild(info(av.frase, av.leve ? 'leve' : 'aten'));
    var serie = serieDaMoeda(unidades, t.moeda);
    if (serie.length) {
      var g = el('div', 'graf'); k.appendChild(g);
      GRAFICOS.push(function(){ graficoDiario(g, serie, t.moeda); });
      k.appendChild(chaveDoGrafico(serie)); k.appendChild(tabelaDoGrafico(serie, t.moeda));
    }
    box.appendChild(k);
  }
  function desenharTotais(c, box){
    var totais = c.dados.totaisPorMoeda || [];
    if (!totais.length) { var v = el('div', 'painel'); v.appendChild(vazioComIcone('ligar', 'Ainda não há custo do WhatsApp para somar: nenhuma clínica desta conta tem custo recebido da Meta.')); box.appendChild(v); return; }
    var grade = el('div', 'grade-kpi'); totais.forEach(function(t){ desenharTotalDaMoeda(c, t, grade); }); box.appendChild(grade);
  }
  // para onde foi o dinheiro: a barra empilhada (cada tipo na sua cor, que segue o TIPO) e, logo abaixo, a legenda que é também a tabela
  function desenharCategorias(u, card){
    var fatias = fatiasDeCategoria(u.porCategoria || []);
    if (!fatias.length) return;
    card.appendChild(el('h3', 'sec-t', 'Para onde foi o dinheiro'));
    var p = el('div', 'pilha'); p.setAttribute('role', 'img'); p.setAttribute('aria-label', 'Custo por tipo de mensagem: ' + fatias.map(function(f){ return nomeDaCategoria(f.categoria) + ' ' + numeroTxt(f.pct, 1) + '%'; }).join('; '));
    fatias.forEach(function(f){ var d = el('div', 'fatia c' + f.slot); d.style.flex = f.pct + ' 0 0'; if (f.pct >= 14) d.textContent = numeroTxt(f.pct, 0) + '%'; d.title = nomeDaCategoria(f.categoria) + ': ' + dinheiroTxt(f.custo) + ' (' + numeroTxt(f.pct, 1) + '%)'; p.appendChild(d); });
    card.appendChild(p);
    var l = el('div', 'leg'), h = el('div', 'l cab'), hn = el('span', 'nm', 'Tipo de mensagem'); h.appendChild(hn); h.appendChild(el('span', 'v m', 'Mensagens')); h.appendChild(el('span', 'v', 'Custo e parte')); l.appendChild(h);
    fatias.forEach(function(f){
      var r = el('div', 'l'), nm = el('span', 'nm'); nm.appendChild(el('i', 'c' + f.slot)); nm.appendChild(el('span', null, nomeDaCategoria(f.categoria)));
      r.appendChild(nm); r.appendChild(el('span', 'v m', numeroTxt(f.volume))); r.appendChild(el('span', 'v f', dinheiroTxt(f.custo) + ' · ' + numeroTxt(f.pct, 0) + '%')); l.appendChild(r);
    });
    card.appendChild(l);
  }
  function desenharUnidadeDoCusto(u, fontes, periodo, box){
    var c = el('div', 'painel'), top = el('div', 'clinica-topo'); top.appendChild(el('h2', null, u.nome));
    top.appendChild(u.moeda ? el('span', 'moeda', String(u.moeda).toUpperCase() + ' · cobrado em ' + moedaNome(u.moeda)) : selo('sem custo ainda', 'off'));
    c.appendChild(top);
    if (!u.moeda) {
      var fc = null; (fontes || []).forEach(function(f){ if (f.fonte === 'whatsapp_custo') fc = f; });
      c.appendChild(vazioComIcone('ligar', fc ? situacaoDaFonte(fc).texto : 'Nenhum custo do WhatsApp chegou da Meta para esta clínica ainda.'));
      box.appendChild(c); return;
    }
    var av = avisoDeDados(u.completo, u.completoDesde, u.completoAte, periodo);
    if (u.custo == null) {
      var depois = u.completoDesde && periodo && periodo.ate && u.completoDesde > periodo.ate;
      c.appendChild(depois
        ? vazioComIcone('relogio', 'Esta clínica só começou a ser lida em ' + diaCurto(u.completoDesde) + ': não há dado neste período. Escolha um período mais recente.', 'seco')
        : vazioComIcone('relogio', 'Nenhum dia deste período chegou da Meta ainda' + (u.completoAte ? ' (dados até ' + diaCurto(u.completoAte) + ')' : '') + '. Isto não é zero: é número que ainda não chegou.', 'seco'));
      box.appendChild(c); return;
    }
    var cp = u.comparacao, dl = cp && cp.atual && cp.anterior ? delta(cp.variacaoCustoPct) : null;
    c.appendChild(trioDe([['Custo no período', dinheiroTxt(u.custo), dl], ['Mensagens enviadas', numeroTxt(u.volume)], ['Custo médio por mensagem', u.custoPorMensagem ? dinheiroTxt(u.custoPorMensagem, 4) : '—']]));
    if (av) c.appendChild(info(av.leve ? av.frase : av.frase + ' O total mostra só o que já chegou.', av.leve ? 'leve' : 'aten'));
    if (cp) {
      if (!cp.atual || !cp.anterior) c.appendChild(info('Ainda não há dias em comum com o período anterior para comparar.', 'leve'));
      else {
        var t = 'Período anterior (' + periodoTxt(cp.anterior) + '): ' + dinheiroTxt(cp.anterior.custo) + ' em ' + numeroTxt(cp.anterior.volume) + ' mensagens. O custo ' + variacaoTxt(cp.variacaoCustoPct) + '.';
        if (!cp.completo && cp.cortadoEm) t += ' Comparação só até ' + diaCurto(cp.cortadoEm) + ': são os dias que já chegaram nos dois períodos.';
        c.appendChild(info(t, !cp.completo && cp.cortadoEm ? 'aten' : 'leve'));
      }
    }
    var fk = null; (fontes || []).forEach(function(f){ if (f.fonte === 'whatsapp_custo') fk = f; });
    if (fk && fk.codigo === 'custo_estimado_kapso') c.appendChild(info('Custo ESTIMADO: mensagens cobráveis da Kapso (as que a Meta marca como cobráveis) × a tarifa pública da Meta para o Brasil na data, em dólar. Não é a fatura.', 'leve'));
    desenharCategorias(u, c);
    box.appendChild(c);
  }
  function desenharCustos(c, fontesResp){
    var box = limpar($('conteudo')), porSlug = {}, anterior = null;
    if (fontesResp && fontesResp.dados) (fontesResp.dados.unidades || []).forEach(function(u){ porSlug[u.unidade] = u.fontes; });
    (c.dados.unidades || []).forEach(function(u){ if (!anterior && u.comparacao && u.comparacao.anterior) anterior = u.comparacao.anterior; });
    cabecalho(c.periodo, anterior);
    desenharTotais(c, box);
    (c.dados.unidades || []).forEach(function(u){ desenharUnidadeDoCusto(u, porSlug[u.unidade], c.periodo, box); });
    box.appendChild(el('p', 'nota-fim', 'Dólar e real nunca são somados: cada clínica aparece na moeda em que a Meta cobra. Os dias são os da Meta (o fim da noite pode cair no dia seguinte). O que ainda não chegou da Meta aparece hachurado e como «dados até…», nunca como zero. O custo de hoje só aparece amanhã: a Meta fecha cada dia no dia seguinte.'));
  }

  // ── aba: modelos ──
  function taxaTxt(p){ return p == null ? '—' : numeroTxt(p, 1) + '%'; }
  function desenharModelos(m){
    var box = limpar($('conteudo')), unidades = (m.dados && m.dados.unidades) || [];
    cabecalho(m.periodo, null);
    unidades.forEach(function(u){
      var s = situacaoDosModelos(u.insights, u.registrosDoCrm), pelaCrm = u.fonteDosNumeros === 'crm', ns = typeof u.naoSairam === 'number' ? u.naoSairam : 0, c = el('div', 'painel'), top = el('div', 'clinica-topo'); top.appendChild(el('h2', null, u.nome)); top.appendChild(ns > 0 ? selo('Atenção: mensagens não saíram', 'ruim') : selo(pelaCrm ? 'Pelo CRM' : s.rotulo, pelaCrm ? 'seco' : s.classe)); c.appendChild(top);
      // PROBLEMA que a gestão precisa ver: o CRM mandou e o WhatsApp nunca recebeu (ex.: saldo da Kapso esgotado). Não conta como enviada.
      if (ns > 0) c.appendChild(info(numeroTxt(ns) + (ns === 1 ? ' mensagem de modelo não saiu' : ' mensagens de modelo não saíram') + ': o CRM mandou, mas o WhatsApp nunca as recebeu (por exemplo, o saldo da Kapso acabou). Elas NÃO estão contadas como enviadas. Veja a Kapso.', 'aten'));
      if (!s.ok && !pelaCrm) { c.appendChild(vazioComIcone(s.classe === 'off' ? 'ligar' : s.classe === 'ruim' ? 'alerta' : 'modelo', s.texto, s.classe === 'seco' ? 'seco' : s.classe === 'ruim' ? 'ruim' : '')); box.appendChild(c); return; }
      // sem número da Meta, os números são os envios que o CRM registrou: a tela diz de onde vêm (e por que a Meta não fornece, quando é conta do aplicativo)
      if (pelaCrm) c.appendChild(info(textoPeloCrm(u.insights && u.insights.estado), 'leve'));
      var t = u.totais || {};
      c.appendChild(trioDe([['Enviadas', numeroTxt(t.enviadas)], ['Entregues (% das enviadas)', numeroTxt(t.entregues) + ' (' + taxaTxt(t.taxaEntrega) + ')'], ['Lidas (% das entregues)', numeroTxt(t.lidas) + ' (' + taxaTxt(t.taxaLeitura) + ')']]));
      if (typeof t.falhas === 'number' && t.falhas > 0) c.appendChild(info(numeroTxt(t.falhas) + (t.falhas === 1 ? ' mensagem falhou' : ' mensagens falharam') + ' (o WhatsApp não conseguiu entregar).', 'aten'));
      if (u.crm && u.crm.diferenca && (u.crm.diferenca.enviadas !== 0 || u.crm.diferenca.entregues !== 0 || u.crm.diferenca.lidas !== 0)) c.appendChild(info('O CRM registrou ' + numeroTxt(u.crm.totais.enviadas) + ' envios de modelo e a Meta contou ' + numeroTxt(t.enviadas) + ': a Meta é a que vale; o CRM só enxerga o que ele mesmo mandou.', 'leve'));
      c.appendChild(el('h3', 'sec-t', 'Por modelo'));
      var vezes = {}; (u.modelos || []).forEach(function(x){ vezes[x.nome] = (vezes[x.nome] || 0) + 1; });
      (u.modelos || []).forEach(function(x){
        var nomeM = vezes[x.nome] > 1 ? x.nome + ' · ' + idiomaTxt(x.idioma) : x.nome;
        var r = el('div', 'mod'), n = el('div', 'mod-n'); n.appendChild(el('b', null, nomeM)); n.appendChild(el('span', null, numeroTxt(x.enviadas) + ' enviadas')); r.appendChild(n);
        var f = el('div', 'funil'); f.setAttribute('role', 'img'); f.setAttribute('aria-label', nomeM + ': ' + taxaTxt(x.taxaEntrega) + ' das enviadas foram entregues e ' + taxaTxt(x.taxaLeitura) + ' das entregues foram lidas');
        var e = el('i', 'e'), l = el('i', 'l'); e.style.width = Math.min(100, x.taxaEntrega || 0) + '%'; l.style.width = x.enviadas > 0 ? Math.min(100, (x.lidas / x.enviadas) * 100) + '%' : '0%'; f.appendChild(e); f.appendChild(l); r.appendChild(f);
        var d = el('div', 'mod-d'); [['Entregues', taxaTxt(x.taxaEntrega) + ' das enviadas'], ['Lidas', taxaTxt(x.taxaLeitura) + ' das entregues']].concat(typeof x.falhas === 'number' ? [['Falhas', numeroTxt(x.falhas)]] : [['Cliques', numeroTxt(x.cliques)]]).concat(typeof x.naoSairam === 'number' && x.naoSairam > 0 ? [['Não saíram', numeroTxt(x.naoSairam)]] : []).forEach(function(y){ var s2 = el('span', null, y[0] + ' '); s2.appendChild(el('b', null, y[1])); d.appendChild(s2); }); r.appendChild(d);
        c.appendChild(r);
      });
      box.appendChild(c);
    });
    if (!unidades.length) box.appendChild(vazioComIcone('modelo', 'Nenhuma clínica nesta conta.'));
    box.appendChild(el('p', 'nota-fim', 'A Meta conta quantas mensagens de cada modelo foram enviadas, chegaram e foram lidas; ela não mostra o custo de cada modelo (o custo por tipo de mensagem está na aba «Custo do WhatsApp»). Os dias são os da Meta. Onde aparece «Pelo CRM», os números são os envios que o CRM registrou, com o status de entrega que o WhatsApp devolveu: é o estado de agora de cada mensagem, então o número de um dia ainda pode crescer.'));
  }

  // ── aba: situação das fontes ──
  var ICONE_DA_FONTE = { whatsapp_custo: 'zap', whatsapp_modelos: 'modelo', meta_ads: 'barras', instagram: 'camera' };
  function desenharFontes(r){
    var box = limpar($('conteudo')), unidades = (r.dados && r.dados.unidades) || [];
    cabecalho(null, null);
    unidades.forEach(function(u){
      var c = el('div', 'painel'), top = el('div', 'clinica-topo'); top.appendChild(el('h2', null, u.nome)); c.appendChild(top);
      (u.fontes || []).forEach(function(f){
        var s = situacaoDaFonte(f), l = el('div', 'fonte'), ic = el('span', 'ic ' + s.classe), mid = el('div');
        ic.appendChild(icone(ICONE_DA_FONTE[f.fonte] || 'info')); mid.appendChild(el('b', null, nomeDaFonte(f.fonte))); mid.appendChild(el('p', null, s.texto));
        l.appendChild(ic); l.appendChild(mid); l.appendChild(selo(s.rotulo, s.classe)); c.appendChild(l);
      });
      box.appendChild(c);
    });
    if (!unidades.length) box.appendChild(vazioComIcone('ligar', 'Nenhuma clínica nesta conta.'));
    box.appendChild(el('p', 'nota-fim', '«Funcionando» quer dizer ligado e com número recente da Meta. Isto não prova que o número bate com o do Gerenciador de Anúncios ou do WhatsApp Manager.'));
  }

  // ── o que carregar em cada aba ──
  function caminhosDaAba(){
    if (ABA === 'custos') return ['/api/v1/whatsapp/custos?periodo=' + PERIODO + '&comparar=anterior&granularidade=dia', '/api/v1/fontes'];
    if (ABA === 'modelos') return ['/api/v1/whatsapp/modelos?periodo=' + PERIODO];
    if (ABA === 'anuncios') return caminhosDeAnuncios();
    if (ABA === 'funil') return caminhosDoFunil();
    if (ABA === 'instagram') return ['/api/v1/instagram/resumo?periodo=' + PERIODO + '&comparar=anterior', '/api/v1/instagram/serie?periodo=' + PERIODO + '&granularidade=dia', '/api/v1/instagram/posts?periodo=' + PERIODO + '&limite=8'];
    return ['/api/v1/fontes'];
  }
  function desenharDaAba(d){
    if (ABA === 'custos') { desenharCustos(d[0], d[1]); desenharGraficos(); }
    else if (ABA === 'modelos') desenharModelos(d[0]);
    else if (ABA === 'anuncios') { desenharAnuncios(d); desenharGraficos(); }
    else if (ABA === 'funil') desenharFunil(d);
    else if (ABA === 'instagram') { desenharInstagram(d[0], d[1], d[2]); desenharGraficos(); }
    else desenharFontes(d[0]);
  }
  // o que ficou guardado na aba do navegador (só serve para pintar na hora, enquanto a API é consultada de novo); sem o principal = nada
  function guardadoDaAba(){
    var c = caminhosDaAba(), out = [];
    for (var i = 0; i < c.length; i++) { var h = guardadoDe(c[i]); if (!h && i === 0) return null; out.push(h ? h.d : null); }
    return out;
  }
  // sessão vencida: aceita uma sessão NOVA sem recarregar a tela. A mesma sessão vencida que o menu devolver é ignorada (nada de chamar a API à toa);
  // o menu é perguntado de novo a cada 8 s (só um postMessage, nenhuma chamada ao servidor), no máximo 8 vezes
  var CICLO_DE_SESSAO = false;
  function esperarSessaoNova(){
    if (CICLO_DE_SESSAO) return; CICLO_DE_SESSAO = true; TENTATIVAS_DE_SESSAO = 0;
    (function ciclo(){ if (S || TENTATIVAS_DE_SESSAO >= 8) { CICLO_DE_SESSAO = false; return; } TENTATIVAS_DE_SESSAO++; pedirSessao(); setTimeout(ciclo, 8000); })();
  }
  function trataErro(e, jaPintou){
    cabecalho(null, null);
    if (e.tipo === 'sem-permissao') { limpar($('conteudo')); $('corpo').hidden = true; esquecerCache(); aviso(e.message, 'erro'); return; }
    if (e.tipo === 'sessao') { SESSAO_RUIM = S ? S.token : SESSAO_RUIM; S = null; ABERTA = false; limpar($('conteudo')); esquecerCache(); $('corpo').hidden = true; aviso(e.message, 'erro'); esperarSessaoNova(); return; }
    if (jaPintou) { aviso(e.message + ' Os números abaixo podem estar desatualizados.', 'erro'); return; }
    var c = limpar($('conteudo')); c.appendChild(vazioComIcone('alerta', e.message || 'Não consegui buscar os números agora.', 'ruim'));
  }
  async function mostrar(forcar){
    var minha = ++GERACAO, c = limpar($('conteudo')), cs = caminhosDaAba(), pintou = false;
    GRAFICOS = [];
    aviso('');
    desenharFiltro();
    $('btAtualizar').disabled = true;
    // reabriu a tela: pinta o que ficou guardado AGORA e confere com a API em seguida (o guardado nunca vale como resposta)
    if (!forcar && !cs.every(naMemoria)) { var g = guardadoDaAba(); if (g) { desenharDaAba(g); pintou = true; } }
    if (!pintou) { var sk = el('div', 'sk'); sk.setAttribute('role', 'status'); sk.setAttribute('aria-label', 'Buscando os números…'); sk.appendChild(el('div')); sk.appendChild(el('div')); c.appendChild(sk); }
    try {
      var ps = cs.map(function(caminho, i){ var q = pegar(caminho, forcar); return i === 0 ? q : q.catch(function(e){ if (e.tipo === 'sem-permissao' || e.tipo === 'sessao') throw e; return null; }); });
      var r = await Promise.all(ps);
      if (minha !== GERACAO) return;
      desenharDaAba(r.map(function(x){ return x && x.d; }));
    } catch (e) { if (minha === GERACAO) trataErro(e, pintou); }
    if (minha === GERACAO) $('btAtualizar').disabled = false;
  }
  $('btAtualizar').addEventListener('click', function(){ mostrar(true); });

  function entrar(){
    if (ABERTA) return; ABERTA = true; SESSAO_RUIM = null;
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
    if (!d) return;
    if (d.event === 'funil-tema') { aplicarTema(d.tema); return; }
    if (d.event !== 'funil-sessao') return;
    aplicarTema(d.tema);
    var novo = d.sessao && d.sessao.token ? d.sessao : null;
    if (novo && SESSAO_RUIM && novo.token === SESSAO_RUIM) return; // a mesma sessão que a API acabou de recusar
    S = novo;
    if (S && !ABERTA) entrar();
  });
  pedirSessao(); setTimeout(function(){ if (!S) pedirSessao(); }, 1500);
  setTimeout(function(){ if (!S) aviso('Abra esta tela pelo menu do CRM (Hoje › Métricas), já logada.', 'erro'); }, 6000);
})();
</script></body></html>`;

/** A página. `origemChatwoot` = a origem do Chatwoot (só ela fala com a página por postMessage). */
export function paginaDasMetricas(origemChatwoot: string): string {
  return comInstagramNaPagina(comFunilNaPagina(comAnunciosNaPagina(comMetricasNaPagina(comContaNaPagina(PAGINA.split('__ORIGEM_CW__').join(`origemDoPai(${JSON.stringify(origemChatwoot)})`).split('__LOGO_DD__').join(LOGO_DD_PNG))))));
}
