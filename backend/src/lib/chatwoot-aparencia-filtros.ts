/**
 * Aparência «WhatsApp Web» — FILTROS POR ETAPA (prévia aprovada pelo João em 11/12/2026: filtros.js). Só vale com a escolha «WhatsApp Web» do menu do perfil; em «Atual» nada muda.
 *
 * Uma fileira curta acima da lista de conversas: «Tudo · Esperando você · Agendados · Resgate · Etapas ▾». O menu «Etapas» tem 4 grupos (Etapa, Qualificação, Consulta, Tratamento).
 * Usa o FILTRO NATIVO do CRM, pela loja do Chatwoot (o mesmo do funil): `setConversationFilters` + `conversationPage/reset` + `emptyAllConversations` + `fetchFilteredConversations`.
 * «Tudo» clica em «Limpar filtros» do próprio Chatwoot. Não cria pasta, não grava nada.
 *
 * A contagem vem de `POST /conversations/filter` (consulta, não grava; `meta.all_count`) e só aparece quando é maior que 0. Os chips são recontados a cada 90 s (com a aba à vista);
 * os números do menu só são pedidos quando o menu abre (e valem 90 s): 24 consultas de uma vez, de tempos em tempos, só para quem abre o menu.
 * A fileira NÃO é recriada a cada passada: só se refaz quando sai da tela ou muda de pai (guarda `isConnected` + mesmo pai da lista). Sem animação de entrada (o João reclamou do pisca).
 *
 * Cuidados: CSS sem barra invertida e escopado em `html[data-dd-wap][data-dd-wa]`; nenhum innerHTML; o ouvinte de teclado e de clique do documento só existe com o menu aberto.
 */
const P = 'html[data-dd-wap][data-dd-wa]';
const D = `${P}[data-wap-escuro]`;

export const CSS_FILTROS = `
@keyframes ddFeMenu{from{opacity:0;transform:translateY(-4px) scale(.98)}to{opacity:1;transform:none}}
${P} [data-fe-barra]{display:flex!important;flex-wrap:wrap!important;gap:6px!important;padding:0 12px 10px!important}
${P} [data-fe-barra] button{flex:0 0 auto!important;display:inline-flex!important;align-items:center!important;gap:5px!important;height:28px!important;padding:0 11px!important;border-radius:999px!important;border:0!important;background:var(--wa-cinza)!important;color:var(--wa-ic)!important;font:500 12.5px/1 var(--dd-wa-fonte)!important;cursor:pointer!important;white-space:nowrap!important;transition:background-color .18s,color .18s,transform .16s var(--dd-ap-mola)!important}
${P} [data-fe-barra] button:hover{background:#e4e8eb!important;color:var(--wa-txt)!important}
${P} [data-fe-barra] button:active{transform:scale(.94)!important}
${P} [data-fe-barra] button:focus-visible{outline:2px solid #00a884!important;outline-offset:2px!important}
${P} [data-fe-barra] button[aria-pressed="true"]{background:#d9fdd3!important;color:#008069!important;font-weight:600!important}
${P} [data-fe-barra] button i{font-style:normal!important;font-size:11.5px!important;color:var(--wa-sub)!important;font-variant-numeric:tabular-nums!important}
${P} [data-fe-barra] button[aria-pressed="true"] i{color:#008069!important}
${P} [data-fe-barra] button .fe-seta{font-size:10px!important;opacity:.7!important}
${P} [data-fe-menu]{position:fixed!important;z-index:9999!important;width:240px!important;max-height:min(60vh,440px)!important;overflow-y:auto!important;scrollbar-width:thin!important;background:var(--wa-in)!important;color:var(--wa-txt)!important;border-radius:12px!important;padding:6px 0!important;box-shadow:0 10px 30px rgba(11,20,26,.18),0 2px 6px rgba(11,20,26,.08)!important;animation:ddFeMenu .16s var(--dd-ap-suave)!important;font:400 14px/1.3 var(--dd-wa-fonte)!important}
${P} [data-fe-menu] h4{margin:8px 16px 4px!important;font:600 11px/1 var(--dd-wa-fonte)!important;letter-spacing:.06em!important;text-transform:uppercase!important;color:var(--wa-sub)!important}
${P} [data-fe-menu] button{display:flex!important;justify-content:space-between!important;align-items:center!important;width:100%!important;min-height:36px!important;padding:9px 16px!important;border:0!important;background:none!important;text-align:left!important;color:var(--wa-txt)!important;cursor:pointer!important;font:inherit!important;transition:background-color .12s!important}
${P} [data-fe-menu] button:hover,${P} [data-fe-menu] button:focus-visible{background:var(--wa-cinza)!important;outline:none!important}
${P} [data-fe-menu] button[aria-pressed="true"]{color:#008069!important;font-weight:600!important}
${P} [data-fe-menu] button i{font-style:normal!important;font-size:12px!important;color:var(--wa-sub)!important;font-variant-numeric:tabular-nums!important}
${P} [data-fe-menu] button[data-zero]{color:var(--wa-sub)!important}
${D} [data-fe-barra] button:hover{background:#2a3942!important}
${D} [data-fe-barra] button[aria-pressed="true"]{background:#103529!important;color:#d9fdd3!important}
@media (prefers-reduced-motion: reduce){
${P} [data-fe-menu]{animation:none!important}
${P} [data-fe-barra] button{transition:none!important}
}
`.trim();

/**
 * Funções puras dos filtros (testadas com `new Function`):
 *  - consultaDe(q): o corpo do POST de contagem e de busca ({ payload: [...] }), sempre com «status = aberta» na frente; q = [[campo, [valores]]];
 *  - filtrosDaTela(q): os mesmos filtros no formato que a loja do Chatwoot guarda (`setConversationFilters`);
 *  - rotuloChip(c, ativo, n): o texto do botão. O chip do menu mostra a escolha feita; contagem só quando maior que 0;
 *  - ativoDoChip(c, ativo): o botão está marcado? (o do menu, quando a escolha veio dele);
 *  - contagemDe(dado): meta.all_count da resposta (ou o tamanho da lista), null quando não dá para saber.
 */
export const LOGICA_FILTROS_JS = String.raw`
  var FE_GRUPOS = [
    { titulo: 'Etapa', campo: 'etapa', valores: ['Novo lead', 'Sofia qualifica', 'Esperando humano', 'Agendado', 'Confirmado', 'Compareceu', 'Fechou', 'Pós-consulta', 'Resgate', 'Perdido', 'Frio'] },
    { titulo: 'Qualificação', campo: 'qualificacao', valores: ['Quente', 'Morno', 'Frio'] },
    { titulo: 'Consulta', campo: 'situacao_consulta', valores: ['Agendado', 'Confirmado', 'Atendido', 'Não compareceu', 'Remarcado', 'Desmarcado'] },
    { titulo: 'Tratamento', campo: 'etapa_tratamento', valores: ['Entrada', 'Em tratamento', 'Alta', 'Tratamento cancelado'] }
  ];
  var FE_CHIPS = [
    { id: 'tudo', nome: 'Tudo' },
    { id: 'esp', nome: 'Esperando você', q: [['etapa', ['Esperando humano']]], dica: 'A Sofia passou para a equipe: responda primeiro' },
    { id: 'ag', nome: 'Agendados', q: [['etapa', ['Agendado', 'Confirmado']]], dica: 'Consulta marcada ou confirmada' },
    { id: 'resg', nome: 'Resgate', q: [['etapa', ['Resgate']]], dica: 'Pacientes na régua de resgate' },
    { id: 'etapa', nome: 'Etapas', menu: true }
  ];
  function consultaDe(q){
    var l = [{ attribute_key: 'status', filter_operator: 'equal_to', values: ['open'], query_operator: 'and' }], i;
    for (i = 0; i < q.length; i++) l.push({ attribute_key: q[i][0], filter_operator: 'equal_to', values: q[i][1], query_operator: i === q.length - 1 ? null : 'and' });
    return { payload: l };
  }
  function filtrosDaTela(q){
    var l = [{ attribute_key: 'status', filter_operator: 'equal_to', values: [{ id: 'open', name: 'Aberta' }], query_operator: 'and', attribute_model: 'standard' }], i;
    for (i = 0; i < q.length; i++) l.push({ attribute_key: q[i][0], filter_operator: 'equal_to', values: q[i][1].length === 1 ? q[i][1][0] : q[i][1], query_operator: i === q.length - 1 ? null : 'and', attribute_model: 'additional', custom_attribute_type: 'conversation_attribute' });
    return l;
  }
  function ativoDoChip(c, ativo){ return c.menu ? String(ativo).indexOf(':') >= 0 : ativo === c.id; }
  function rotuloChip(c, ativo, n){
    var rot = c.menu && ativoDoChip(c, ativo) ? String(ativo).slice(String(ativo).indexOf(':') + 1) : c.nome;
    return rot + (n > 0 ? ' ' + n : '') + (c.menu ? ' ▾' : '');
  }
  function contagemDe(d){
    var m = d && d.meta && d.meta.all_count;
    if (typeof m === 'number') return m;
    return d && Array.isArray(d.payload) ? d.payload.length : null;
  }
  return { FE_GRUPOS: FE_GRUPOS, FE_CHIPS: FE_CHIPS, consultaDe: consultaDe, filtrosDaTela: filtrosDaTela, ativoDoChip: ativoDoChip, rotuloChip: rotuloChip, contagemDe: contagemDe };
`;

/**
 * A cola com o DOM. Entra no MESMO bloco do modo (`__FILTROS__`), por isso usa `visualWap()` e `loja()`. Só lê; o que escreve é o filtro nativo da loja (a tela da lista).
 */
export const GLUE_FILTROS_JS = String.raw`
  var feAtivo = false, feEscolha = 'tudo', feMenu = null, feBarra = null, feConta = {}, feContaEm = 0, feMenuEm = 0, fePedindo = 0;
  function feNo(tag, texto){ var e = document.createElement(tag); if (texto != null) e.textContent = texto; return e; }
  function feTira(e){ if (e && e.parentNode) e.parentNode.removeChild(e); }
  function feContaId(){ var m = String(location.pathname).match(/\/accounts\/(\d+)/); return m ? m[1] : null; }
  // a contagem é uma CONSULTA (POST /conversations/filter, o mesmo que o filtro nativo faz): não grava nada
  function feContar(chave, q, pronto){
    var ax = window.axios, conta = feContaId(); if (!ax || !ax.post || !conta) return;
    ax.post('/api/v1/accounts/' + conta + '/conversations/filter?page=1', LFE.consultaDe(q), { timeout: 15000 }).then(function(r){ feConta[chave] = LFE.contagemDe(r && r.data); if (pronto) pronto(); }).catch(function(){ feConta[chave] = null; if (pronto) pronto(); });
  }
  function feContarChips(){
    var agora = Date.now(); if (document.hidden || (fePedindo && agora - fePedindo < 20000) || agora - feContaEm < 90000) return;
    feContaEm = agora; fePedindo = agora;
    var i, c;
    for (i = 0; i < LFE.FE_CHIPS.length; i++) { c = LFE.FE_CHIPS[i]; if (c.q) feContar(c.id, c.q, fePintar); }
    fePedindo = 0;
  }
  function feContarMenu(){
    var agora = Date.now(); if (agora - feMenuEm < 90000) return; feMenuEm = agora;
    LFE.FE_GRUPOS.forEach(function(g){ g.valores.forEach(function(v){ feContar(g.campo + ':' + v, [[g.campo, [v]]], feMenuPintar); }); });
  }
  function feAplicar(id, q){
    var s = loja(); if (!s) return;
    feEscolha = id; feFecharMenu();
    if (!q) {
      var limpar = document.querySelector('.conversations-list-wrap button[aria-label="Limpar filtros"]');
      if (limpar) limpar.click(); else s.dispatch('clearConversationFilters');
      fePintar(); return;
    }
    s.dispatch('setConversationFilters', JSON.parse(JSON.stringify(LFE.filtrosDaTela(q))));
    s.dispatch('conversationPage/reset');
    s.dispatch('emptyAllConversations');
    s.dispatch('fetchFilteredConversations', { queryData: LFE.consultaDe(q), page: 1 });
    fePintar();
  }
  // o texto de cada botão só é reescrito quando muda
  function feTexto(b, rot, n, seta){
    var sig = rot + '|' + (n > 0 ? n : '') + '|' + (seta ? 1 : 0); if (b.getAttribute('data-fe-sig') === sig) return;
    b.setAttribute('data-fe-sig', sig);
    while (b.firstChild) b.removeChild(b.firstChild);
    b.appendChild(document.createTextNode(rot));
    if (n > 0) { var i = feNo('i', String(n)); b.appendChild(document.createTextNode(' ')); b.appendChild(i); }
    if (seta) { var sp = feNo('span', '▾'); sp.className = 'fe-seta'; sp.setAttribute('aria-hidden', 'true'); b.appendChild(document.createTextNode(' ')); b.appendChild(sp); }
  }
  function fePintar(){
    if (!feBarra) return;
    var bs = feBarra.querySelectorAll('button[data-id]'), i;
    for (i = 0; i < bs.length; i++) {
      var c = null, k; for (k = 0; k < LFE.FE_CHIPS.length; k++) if (LFE.FE_CHIPS[k].id === bs[i].getAttribute('data-id')) c = LFE.FE_CHIPS[k];
      if (!c) continue;
      var on = LFE.ativoDoChip(c, feEscolha), rot = c.menu && on ? feEscolha.slice(feEscolha.indexOf(':') + 1) : c.nome;
      if (bs[i].getAttribute('aria-pressed') !== String(on)) bs[i].setAttribute('aria-pressed', String(on));
      feTexto(bs[i], rot, c.q ? feConta[c.id] : 0, !!c.menu);
    }
  }
  function feFecharMenu(){
    if (!feMenu) return;
    feTira(feMenu); feMenu = null;
    document.removeEventListener('mousedown', feAoClicar, true); document.removeEventListener('keydown', feAoTeclar, true);
  }
  function feAoClicar(e){ if (feMenu && !feMenu.contains(e.target) && !(e.target.closest && e.target.closest('[data-fe-barra]'))) feFecharMenu(); }
  function feAoTeclar(e){ if (e.key === 'Escape') feFecharMenu(); }
  function feMenuPintar(){
    if (!feMenu) return;
    var scroll = feMenu.scrollTop; while (feMenu.firstChild) feMenu.removeChild(feMenu.firstChild);
    LFE.FE_GRUPOS.forEach(function(g){
      feMenu.appendChild(feNo('h4', g.titulo));
      g.valores.forEach(function(v){
        var chave = g.campo + ':' + v, n = feConta[chave], b = feNo('button'); b.type = 'button'; b.setAttribute('role', 'menuitem'); b.setAttribute('data-chave', chave);
        b.setAttribute('aria-pressed', String(feEscolha === chave)); if (n === 0) b.setAttribute('data-zero', '');
        b.appendChild(feNo('span', v)); b.appendChild(feNo('i', n > 0 ? String(n) : '')); feMenu.appendChild(b);
      });
    });
    feMenu.scrollTop = scroll;
  }
  function feAbrirMenu(botao){
    feFecharMenu();
    feMenu = feNo('div'); feMenu.setAttribute('data-fe-menu', ''); feMenu.setAttribute('role', 'menu');
    feMenu.addEventListener('click', function(e){
      var b = e.target.closest && e.target.closest('button[data-chave]'); if (!b) return;
      var ch = b.getAttribute('data-chave'), i = ch.indexOf(':');
      feAplicar(ch, [[ch.slice(0, i), [ch.slice(i + 1)]]]);
    });
    feMenuPintar(); feContarMenu();
    var r = botao.getBoundingClientRect(), larg = window.innerWidth || 1024;
    feMenu.style.left = Math.max(8, Math.min(r.left, larg - 250)) + 'px'; feMenu.style.top = (r.bottom + 6) + 'px';
    document.body.appendChild(feMenu);
    var primeiro = feMenu.querySelector('button'); if (primeiro && primeiro.focus) primeiro.focus();
    document.addEventListener('mousedown', feAoClicar, true); document.addEventListener('keydown', feAoTeclar, true);
  }
  // monta a fileira ANTES de «Todas» (se houver) ou da lista; só refaz quando ela sai da tela ou muda de pai. Nunca a cada passada
  function feMontar(){
    var lista = document.querySelector('.conversations-list-wrap .conversations-list'); if (!lista || !lista.parentNode) return;
    var pai = lista.parentNode, f = feBarra;
    if (f && f.isConnected && f.parentNode === pai) return;
    feTira(f);
    f = feNo('div'); f.setAttribute('data-fe-barra', ''); f.setAttribute('role', 'toolbar'); f.setAttribute('aria-label', 'Filtrar conversas');
    LFE.FE_CHIPS.forEach(function(c){ var b = feNo('button'); b.type = 'button'; b.setAttribute('data-id', c.id); if (c.dica) b.title = c.dica; f.appendChild(b); });
    f.addEventListener('click', function(e){
      var b = e.target.closest && e.target.closest('button[data-id]'); if (!b) return;
      var c = null, k; for (k = 0; k < LFE.FE_CHIPS.length; k++) if (LFE.FE_CHIPS[k].id === b.getAttribute('data-id')) c = LFE.FE_CHIPS[k];
      if (!c) return;
      if (c.menu) { e.stopPropagation(); if (feMenu) feFecharMenu(); else feAbrirMenu(b); return; }
      feAplicar(c.id, c.q || null);
    });
    var todas = pai.querySelector(':scope > [data-dd-filtros]');
    pai.insertBefore(f, todas || lista); feBarra = f; fePintar();
  }
  // o filtro foi limpo por outro caminho (o botão do próprio Chatwoot): a fileira volta para «Tudo»
  function feSincronizar(){
    if (feEscolha === 'tudo') return;
    var s = loja(), g = s && s.getters, ap = g && (g.getAppliedConversationFiltersV2 || g.getAppliedConversationFilters);
    if (Array.isArray(ap) && !ap.length) { feEscolha = 'tudo'; fePintar(); }
  }
  function limparFiltros(){
    feFecharMenu(); feTira(feBarra); feBarra = null; feEscolha = 'tudo'; feConta = {}; feContaEm = 0; feMenuEm = 0;
    var bs = document.querySelectorAll('[data-fe-barra]'); for (var i = 0; i < bs.length; i++) feTira(bs[i]);
  }
  function atualizarFiltrosEtapa(){
    if (!visualWap()) { if (feAtivo) { feAtivo = false; limparFiltros(); } return; }
    feAtivo = true;
    try { feMontar(); } catch (e) {}
    try { feSincronizar(); } catch (e) {}
    try { feContarChips(); } catch (e) {}
  }
`;

/** O que entra no `menu.js` no lugar de `__FILTROS__`: as funções puras (`LFE`) e a cola com o DOM. */
export const logicaFiltrosJs = () => `var LFE = (function(){${LOGICA_FILTROS_JS}})();${GLUE_FILTROS_JS}`;
