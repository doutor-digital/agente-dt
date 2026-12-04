/**
 * «Modo WhatsApp» no CRM (Chatwoot 4.19.1) — ideia do Gabriel (GAC), aprovada pelo João (04/12/2026).
 *
 * Por quê: as secretárias vivem no WhatsApp Web e acham o Kommo poluído (3 colunas). Aqui o Chatwoot fica com SÓ 2 colunas, no formato que elas já conhecem:
 *   lista de conversas à esquerda + a conversa à direita. É inspiração de FORMATO — nenhuma marca, logo, ícone ou arte do WhatsApp (nem de concorrente) entra aqui;
 *   a cor de destaque é o azul da Doutor Digital (`--dd-wa-acento`, uma linha no CSS para trocar).
 *
 * O que muda (só VISUAL: este script nunca grava nada em conversa, contato ou etiqueta; tudo é CSS escopado em `html[data-dd-wa]`):
 *  - a barra lateral vira um trilho fino só de ícones (64 px) e abre por cima ao passar o mouse/teclado (a conversa não pula de lugar); no celular (< 768 px)
 *    segue o menu do próprio Chatwoot;
 *  - a lista fica mais larga e legível (nome em destaque, bolinha de não lida na cor de destaque, conversa aberta marcada);
 *  - a conversa ganha fundo suave, balões menores com a hora DENTRO do balão, sem foto ao lado, cantinho reto no lado de quem fala;
 *  - o painel do contato/campos (a 3ª coluna) vira uma GAVETA: fechado por padrão, abre por cima da conversa pelo ícone suspenso do lado direito (o do próprio Chatwoot)
 *    e a conversa não encolhe. Na primeira vez em que a tela abre, se o Chatwoot lembrava a gaveta aberta, ela é fechada (uma única vez por carregamento).
 *
 * Chave (por CONTA do Chatwoot): `CHATWOOT_MODO_WHATSAPP_CONTAS=1,7` — lista de ids de conta separada por vírgula. Vazia/ausente (padrão) = o bloco NÃO ENTRA no `menu.js`
 * e o arquivo sai BYTE A BYTE igual ao de antes. Granularidade de CAIXA não existe: a tela do Chatwoot é uma só para todas as caixas da conta.
 * Cada pessoa pode sair do modo no próprio navegador: abrir qualquer tela com `?modo=padrao` (volta com `?modo=whatsapp`); fica guardado no localStorage.
 *
 * Bloco INDEPENDENTE dentro do `menu.js` (`;try{ … }catch(e){}`): se falhar ao executar, o menu, a assistente, o guia e o selo seguem.
 * Claro (tema padrão): as cores de fundo/balão só valem fora do tema escuro (`html:not(.dark)`); o layout de 2 colunas vale nos dois.
 * Dependências do Chatwoot 4.19.1 (o que quebra se atualizar): ver os seletores em CSS_MODO_WHATSAPP; todos falham «aberto» (sem efeito, nunca sem tela).
 */

/** Lê `CHATWOOT_MODO_WHATSAPP_CONTAS`: ids inteiros positivos, únicos; lixo é ignorado. Vazio = desligado. */
export function modoWhatsappContas(env: NodeJS.ProcessEnv = process.env): number[] {
  const ids = String(env.CHATWOOT_MODO_WHATSAPP_CONTAS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^[1-9]\d{0,9}$/.test(s))
    .map(Number);
  return [...new Set(ids)].sort((a, b) => a - b);
}

export const modoWhatsappLigado = (env: NodeJS.ProcessEnv = process.env): boolean => modoWhatsappContas(env).length > 0;

const R = 'html[data-dd-wa]';
const SEM_ESCURO = 'html[data-dd-wa]:not(.dark)';
const RECOLHIDA = `${R} aside:not(:hover):not(:focus-within)`;

/**
 * O CSS inteiro, uma regra por item. TODA regra começa em `html[data-dd-wa]` (ou está dentro de um @media): sem o atributo no <html>, nada muda (um teste confere).
 * Sem `url(...)`, sem imagem, sem fonte externa.
 */
const REGRAS: string[] = [
  `${R}{--dd-wa-acento:#2781F6;--dd-wa-saida:#D9E8FF;--dd-wa-fundo:#EDF1F7}`,
  // ── trilho de ícones (só telas de computador; no celular vale o menu do Chatwoot) ─────────────────────────────────────────
  '@media (min-width:768px){',
  `${R} aside{width:64px!important;min-width:64px;flex:0 0 64px;position:relative;z-index:50;transition:width .16s ease,margin .16s ease,box-shadow .16s ease}`,
  `${R} aside:hover,${R} aside:focus-within{width:224px!important;flex-basis:224px!important;margin-right:-160px;box-shadow:6px 0 24px rgba(16,24,40,.14)}`,
  `${RECOLHIDA} nav a{justify-content:center;padding-left:0;padding-right:0}`,
  `${RECOLHIDA} nav a>div:not(:first-child),${RECOLHIDA} nav a>span[class*="chevron"]{display:none}`,
  `${RECOLHIDA} nav li>ul,${RECOLHIDA} nav li>div{display:none}`,
  `${RECOLHIDA} nav [data-oport-menu],${RECOLHIDA} nav [data-mkt-menu],${RECOLHIDA} nav [data-gestor-menu],${RECOLHIDA} nav [data-metricas-menu]{display:none}`,
  `${RECOLHIDA}>section:first-of-type>div:first-child>div:not(:first-child),${RECOLHIDA}>section:first-of-type>div:nth-child(2){display:none}`,
  `${RECOLHIDA}>section:first-of-type>div:first-child{justify-content:center}`,
  `${RECOLHIDA}>section:last-of-type button>div{display:none}`,
  // a barra por papel (chatwoot-barra-papel.ts): sem o rótulo «Ferramentas» no trilho; o contador vermelho das pastas (escondidas no trilho) vira uma bolinha vermelha no ícone de «Conversas»
  `${RECOLHIDA} nav [data-dd-ferramentas]{display:none}`,
  `${RECOLHIDA} nav li:has(a[data-dd-conta])>a:first-child{position:relative}`,
  `${RECOLHIDA} nav li:has(a[data-dd-conta])>a:first-child::after{content:"";position:absolute;top:3px;right:14px;width:10px;height:10px;border-radius:50%;background:#DC2626;box-shadow:0 0 0 2px #fff}`,
  `${R} .conversations-list-wrap{width:340px!important;flex:0 0 340px}`,
  '}',
  '@media (min-width:1280px){',
  `${R} .conversations-list-wrap{width:380px!important;flex-basis:380px}`,
  '}',
  // ── lista de conversas ────────────────────────────────────────────────────────────────────────────────────────────────────
  `${R} .conversations-list-wrap .conversation{transition:background-color .12s}`,
  `${SEM_ESCURO} .conversations-list-wrap .conversation:hover{background:#F5F7FA}`,
  `${SEM_ESCURO} .conversations-list-wrap .conversation.active{background:rgba(39,129,246,.09)}`,
  `${R} .conversations-list-wrap .conversation h4.conversation--user{font-size:15px;font-weight:600}`,
  `${R} .conversations-list-wrap .conversation span.bg-n-teal-9{background:var(--dd-wa-acento)}`,
  // ── a conversa: fundo, balões, sem foto ao lado ───────────────────────────────────────────────────────────────────────────
  `${SEM_ESCURO} .conversation-panel{background:var(--dd-wa-fundo)}`,
  `${R} .message-bubble-container{margin-bottom:3px}`,
  `${R} .message-bubble-container>div{grid-template-columns:minmax(0,1fr)!important}`,
  `${R} .message-bubble-container [class*="grid-area:avatar"]{display:none}`,
  `${R} .message-bubble-container [class*="grid-area:bubble"]{margin-left:0!important;margin-right:0!important}`,
  // max-width em vw (não em %): % de um pai que se ajusta ao conteúdo estrangula o balão
  `${R} .left-bubble,${R} .right-bubble{display:flex;flex-wrap:nowrap;align-items:flex-end;column-gap:12px;padding:6px 10px 5px!important;border-radius:10px;max-width:min(560px,86vw)!important;box-shadow:0 1px 1px rgba(16,24,40,.10)}`,
  `${R} .left-bubble{border-top-left-radius:2px}`,
  `${R} .right-bubble{border-top-right-radius:2px}`,
  `${R} .left-bubble>div:first-child,${R} .right-bubble>div:first-child{flex:1 1 auto;min-width:0}`,
  `${R} .left-bubble>div:not(:first-child),${R} .right-bubble>div:not(:first-child){margin:0 0 0 auto!important;font-size:11px;line-height:14px;flex:0 0 auto;padding-top:2px}`,
  `${SEM_ESCURO} .left-bubble{background:#fff!important}`,
  `${SEM_ESCURO} .right-bubble.bg-n-solid-blue{background:var(--dd-wa-saida)!important}`,
  // ── o painel do contato vira gaveta por cima da conversa (a conversa não encolhe) ──────────────────────────────────────────
  `${R} .conversation-details-wrap~div.fixed,${R} .conversation-details-wrap~div[class*="transition-transform"]{position:fixed!important;top:0;right:0;height:100%;width:min(380px,100vw)!important;min-width:0!important;max-width:100vw;z-index:60;box-shadow:-14px 0 36px rgba(16,24,40,.18)}`,
];

export const CSS_MODO_WHATSAPP = REGRAS.join('\n');

// String.raw: o que está aqui é o JavaScript que o navegador recebe. Sem crases nem «${» aqui dentro.
const MODO_JS = String.raw`(function(){
  if (window.top !== window || window.__modoWhatsappDD) return; window.__modoWhatsappDD = 1;
  var CONTAS = __CONTAS__, CSS = __CSS__;
  var ATRIBUTO = 'data-dd-wa', ESTILO = 'data-dd-wa-estilo', SAIDA = 'dd:modo-whatsapp';
  var fechou = false, estava = false;

  function contaDaUrl(){ var m = location.pathname.match(/\/accounts\/(\d+)/); return m ? Number(m[1]) : null; }
  // ?modo=padrao sai do modo neste navegador; ?modo=whatsapp volta (fica no localStorage, só deste navegador)
  function escolhaDaUrl(){
    try {
      var m = String(location.search || '').match(/[?&]modo=(padrao|whatsapp)(?:&|$)/); if (!m) return;
      if (m[1] === 'padrao') localStorage.setItem(SAIDA, 'off'); else localStorage.removeItem(SAIDA);
    } catch (e) {}
  }
  function saiu(){ try { return localStorage.getItem(SAIDA) === 'off'; } catch (e) { return false; } }
  function ligado(){ var c = contaDaUrl(); return c !== null && CONTAS.indexOf(c) >= 0 && !saiu(); }

  function garantirEstilo(){
    if (document.querySelector('style[' + ESTILO + ']')) return;
    var st = document.createElement('style'); st.setAttribute(ESTILO, '1'); st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }
  // a gaveta do contato começa FECHADA: se o Chatwoot lembrava «aberta», fecha uma vez (pela própria ação dele, a mesma do botão de fechar). Sem estado: não faz nada.
  function fecharGaveta(){
    if (fechou) return;
    try {
      var app = document.getElementById('app'), vue = app && app.__vue_app__;
      var store = vue && vue.config && vue.config.globalProperties && vue.config.globalProperties.$store;
      var ui = store && store.getters && store.getters.getUISettings;
      if (!ui) return; // o Chatwoot ainda não carregou: tenta na próxima passada
      fechou = true;
      if (ui.is_contact_sidebar_open === true) store.dispatch('updateUISettings', { uiSettings: { is_contact_sidebar_open: false } });
    } catch (e) { fechou = true; }
  }
  function passar(){
    escolhaDaUrl();
    var on = ligado(), html = document.documentElement;
    if (on) {
      garantirEstilo();
      if (html.getAttribute(ATRIBUTO) !== '1') html.setAttribute(ATRIBUTO, '1');
      if (!estava) fechou = false;
      fecharGaveta();
    } else if (html.hasAttribute(ATRIBUTO)) html.removeAttribute(ATRIBUTO);
    estava = on;
  }
  // uma checagem barata por segundo (só endereço + um atributo): nada de observar o DOM inteiro do Chatwoot
  setInterval(passar, 1000);
  passar();
})();`;

/** O JavaScript do modo WhatsApp, pronto para ir no `menu.js`; VAZIO sem `CHATWOOT_MODO_WHATSAPP_CONTAS` (o menu.js então não muda um byte). */
export function modoWhatsappJs(env: NodeJS.ProcessEnv = process.env): string {
  const contas = modoWhatsappContas(env);
  if (contas.length === 0) return '';
  // JSON dentro de <script>: «<» escapado para o CSS/ids nunca fecharem a tag por acidente
  const seguro = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');
  return MODO_JS.split('__CONTAS__').join(seguro(contas)).split('__CSS__').join(seguro(CSS_MODO_WHATSAPP));
}
