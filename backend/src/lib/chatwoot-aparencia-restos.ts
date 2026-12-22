/**
 * Aparência «WhatsApp Web» — RESTOS DO SISTEMA ANTIGO (21/12/2026; reavaliação de ~/Documentos/Relatorios/avaliacao-front-crm-2026-12-21, confusão nº 3). Só TELA: nada aqui grava no Chatwoot nem chama a API.
 * Só vale com a escolha «WhatsApp Web» (html[data-dd-wap]); em «Atual» nada muda e, ao voltar para «Atual», tudo o que este módulo trocou é desfeito.
 *
 *  1. UM PAR SÓ para fechar a conversa: «Arquivar» / «Desarquivar». O botão (lote 3) já diz isso; aqui a SETA ao lado dele (Adiar, Deixar pendente: estados que o CRM não usa e que escondem a conversa dos filtros) some,
 *     e as linhas de sistema do histórico dizem o mesmo par («Fulano arquivou a conversa», «Arquivada sozinha: 3 dias sem mensagem», «Desarquivada sozinha: o paciente escreveu de novo»).
 *  2. FRASES DO CHATWOOT no histórico em português de gente: «atribuiu a si mesmo essa conversa» vira «assumiu a conversa» («Atribuído a X por Y» já é português e fica); «definiu a prioridade para urgent» vira «definiu a prioridade como urgente»;
 *     «Sistema de Automação» vira «A automação». A frase só troca o texto na tela (o atributo `content` e o que o servidor guarda não mudam).
 *  3. ETIQUETAS TÉCNICAS fora da vista: «Resolvida auto» (etiqueta de arquivamento automático), «Em espera» (etapa velha da Kommo, sem par na tela nova) e as `kommo-…` somem do menu ☰ e da ficha (nada é apagado).
 *  4. MENU ☰ sem jargão: «Pastas» vira «Filtros salvos», «Canais» vira «Números» e o código que o Chatwoot escreve ao lado do nome do número some.
 *  5. MENU ⋮ do cabeçalho: «Bloquear Contato» vira «Bloquear paciente» e «Enviar Transcrição» vira «Enviar a conversa por e-mail» (só o texto).
 *  6. BUSCA (/search): a linha da conversa abre com o NOME DO PACIENTE (e o tempo embaixo), sem «#2836», sem o nome da caixa e sem o «De:».
 *  8. (22/12) As iniciais da bolinha do avatar são refeitas pelo nome do PRÓPRIO item («Léo (teste)» → «LT», não «L(»; o avatar da atendente não muda). Por padrão (CHATWOOT_MENU_SEM_ETAPAS=0 desliga; medido em 21/12: 0 conversa aberta com etiqueta «etapa-…», e 1 em toda a história, fechada) a lista «Etiquetas» do ☰ e do submenu de Contatos não repete as etapas (`etapa-…`); o grupo some quando não sobra etiqueta e volta quando aparece uma.
 *  7. (21/12, 10 de 10) «Atribuído a X por Política Padrão» perde o «por Política Padrão»; a aba «Mensagem Privada» (computador) e «Nota» (celular) viram «Nota interna» nos dois.
 *

 *  (extra) sem conversa aberta os círculos «Registros» e «Ampliar» não ficam soltos na tela (sobrava o 🕘 sozinho na lista vazia, agora com nome escrito embaixo).
 *
 * Cuidados: texto só por `textContent`/`nodeValue`; CSS escopado em `html[data-dd-wap][data-dd-wa]`, sem barra invertida, sem imagem externa; nenhum innerHTML; nenhum ouvinte novo no documento; nenhum timer.
 */
const P = 'html[data-dd-wap][data-dd-wa]';

// a marca de «oculto» repetida 3 vezes sobe a especificidade: a ficha (aperfeicoar) fixa o display do chip da etiqueta com !important
export const CSS_RESTOS = `
${P} [data-dd-rx-oculto][data-dd-rx-oculto][data-dd-rx-oculto]{display:none!important}
${P} .resolve-actions > div > button:nth-of-type(2){display:none!important}
${P} .resolve-actions > div > button:first-of-type{border-radius:.5rem!important}
${P}:not(:has(ul.conversation-panel)) [data-dd-wa-reg-btn],${P}:not(:has(ul.conversation-panel)) [data-dd-wa-amplo-btn]{display:none!important}
${P} [data-dd-rx-busca]{display:flex!important;flex-direction:column!important}
${P} [data-dd-rx-busca] > :nth-child(2){order:-1!important}
${P} [data-dd-rx-busca] > :nth-child(2) h5{font-size:15px!important;line-height:20px!important;font-weight:600!important}
${P} [data-dd-rx-busca] > :first-child{height:auto!important;margin-bottom:0!important}
`.trim();

/** Funções puras (testadas com `new Function`): nenhuma toca o DOM. */
export const LOGICA_RESTOS_JS = String.raw`
  var RX_PRIO = { urgent: 'urgente', high: 'alta', medium: 'média', low: 'baixa', none: 'nenhuma' };
  var RX_OCULTAS = ['etapa-em-espera'];
  function rxTira(t){ return String(t == null ? '' : t).replace(/^\s+|\s+$/g, ''); }
  // o sujeito da frase: o robô de regras do Chatwoot vira «A automação»; gente e «Sofia» ficam como estão
  function rxQuem(n){ var s = rxTira(n); return /^(Sistema de Automa[cç][aã]o|Automation System)$/i.test(s) ? 'A automação' : s; }
  // etiquetas de MÁQUINA (a Sofia, o anúncio, a semente da demonstração, a etapa e o Kommo): a linha «X adicionou ia-pausada» não diz nada à atendente; a nota privada da própria ação já conta o que houve
  var RX_MAQUINA = ['ia-pausada', 'esperando-humano', 'anuncio', 'demo-semente', 'respondeu-pelo-celular', 'resolvida-auto'];
  function etiquetaDeMaquina(e){ var t = rxTira(e).toLowerCase(); return RX_MAQUINA.indexOf(t) >= 0 || /^kommo-/.test(t) || /^etapa-/.test(t); }
  function fraseDoSistema(t){
    var s = rxTira(t), m;
    // linha só de etiquetas de máquina («added ia-pausada», «adicionou esperando-humano, anuncio»): some (devolve vazio; o glue esconde a linha)
    if ((m = s.match(/^.+? (?:added|removed|adicionou|removeu)(?: a etiqueta| as etiquetas| the label| the labels)? (.+)$/))) { var es = m[1].split(/\s*,\s*/), todas = true; for (var q = 0; q < es.length; q++) if (!etiquetaDeMaquina(es[q])) todas = false; if (todas) return ''; }
    // as mesmas linhas, para conversa antiga guardada em inglês
    if ((m = s.match(/^(.+) self-assigned this conversation$/))) return rxQuem(m[1]) + ' assumiu a conversa';
    if ((m = s.match(/^(.+) set the priority to (urgent|high|medium|low|none)$/i))) return rxQuem(m[1]) + ' definiu a prioridade como ' + RX_PRIO[m[2].toLowerCase()];
    if ((m = s.match(/^Conversation was marked resolved by (.+)$/))) return rxQuem(m[1]) + ' arquivou a conversa';
    if ((m = s.match(/^Conversation was reopened by (.+)$/))) return rxQuem(m[1]) + ' desarquivou a conversa';
    if ((m = s.match(/^Conversa foi marcada como resolvida por (.+)$/))) return rxQuem(m[1]) + ' arquivou a conversa';
    if ((m = s.match(/^Conversa foi reaberta por (.+)$/))) return rxQuem(m[1]) + ' desarquivou a conversa';
    if ((m = s.match(/^A conversa foi marcada como resolvida pelo sistema por ter (\d+) dias? de inatividade\.?$/))) return 'Arquivada sozinha: ' + m[1] + (m[1] === '1' ? ' dia' : ' dias') + ' sem mensagem';
    if (/^O sistema reabriu a conversa devido a uma nova mensagem recebida\.?$/.test(s)) return 'Desarquivada sozinha: o paciente escreveu de novo';
    if ((m = s.match(/^(.+) atribuiu a si mesm[oa] essa conversa$/))) return rxQuem(m[1]) + ' assumiu a conversa';
    // «Atribuído a X por Política Padrão»: «Política Padrão» é o nome interno da regra de atribuição do Chatwoot, não diz nada à atendente: some. «Atribuído a X por Maria» (uma pessoa) já é português e fica como está
    if ((m = s.match(/^(Atribu[ií]do a .+?) por Pol[ií]tica Padr[ãa]o\.?$/i))) return m[1];
    if ((m = s.match(/^(.+) definiu a prioridade para (urgent|high|medium|low|none)$/i))) return rxQuem(m[1]) + ' definiu a prioridade como ' + RX_PRIO[m[2].toLowerCase()];
    if ((m = s.match(/^(.+) removeu a prioridade$/))) return rxQuem(m[1]) + ' tirou a prioridade';
    if ((m = s.match(/^(Sistema de Automa[cç][aã]o) (.+)$/i))) return 'A automação ' + m[2];
    return s;
  }
  // a etiqueta (o texto como o Chatwoot guarda, «resolvida-auto») que a tela não mostra
  function etiquetaOculta(slug){
    var s = rxTira(slug).toLowerCase(); if (!s) return false;
    return s === 'resolvida-auto' || RX_OCULTAS.indexOf(s) >= 0 || /^kommo-/.test(s);
  }
  // o texto da etiqueta pelo endereço do menu ☰ (/label/resolvida-auto)
  function etiquetaDoEndereco(href){ var m = String(href == null ? '' : href).match(/\/(?:label|labels)\/([^\/?#]+)/); if (!m) return ''; try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; } }
  // as etapas aparecem no menu «Etapa»; repeti-las em «Etiquetas» do ☰ confunde (22/12). Só a VISTA: nenhuma etiqueta é apagada nem mudada
  function etiquetaDeEtapa(slug){ return /^etapa-/.test(rxTira(slug).toLowerCase()); }
  // as iniciais da bolinha do avatar: até 2 letras/números, uma por palavra, ignorando parêntese, emoji, hífen e outros sinais («Léo (teste)» → «LT», «🎬 Ana (teste)» → «AT», «Maria-Clara» → «M»)
  function iniciais(nome){
    var ps = rxTira(nome).split(/\s+/), r = '', i, m;
    for (i = 0; i < ps.length && r.length < 2; i++) { m = ps[i].match(/[\p{L}\p{N}]/u); if (m) r += m[0].toUpperCase(); }
    return r;
  }
  var RX_TITULOS = { 'Pastas': 'Filtros salvos', 'Canais': 'Números' };
  function tituloDoMenu(t){ var s = rxTira(t); return Object.prototype.hasOwnProperty.call(RX_TITULOS, s) ? RX_TITULOS[s] : s; }
  var RX_MENU_PONTOS = { 'Bloquear Contato': 'Bloquear paciente', 'Desbloquear Contato': 'Desbloquear paciente', 'Enviar Transcrição': 'Enviar a conversa por e-mail' };
  function textoDoMenuPontos(t){ var s = rxTira(t); return Object.prototype.hasOwnProperty.call(RX_MENU_PONTOS, s) ? RX_MENU_PONTOS[s] : s; }
  // a janela «preencha antes de resolver» (quando falta campo obrigatório ao arquivar): o mesmo par «arquivar / desarquivar»
  // a aba da caixa de resposta: no computador o Chatwoot escreve «Mensagem Privada», no celular a tela escrevia «Nota»; agora é «Nota interna» nos dois, o mesmo nome da lista («🔒 Nota interna»), do fundo âmbar («Nota interna — só a equipe vê») e do selo do balão («Nota interna · o paciente não vê»)
  function textoDaAba(t){ var s = rxTira(t); return /^Mensagem Privada$/i.test(s) ? 'Nota interna' : s; }
  function textoDoArquivar(t){
    var s = rxTira(t);
    if (s === 'Resolver conversa') return 'Arquivar conversa';
    if (s === 'Reabrir conversa') return 'Desarquivar conversa';
    return /antes de resolver esta conversa/.test(s) ? s.replace('antes de resolver esta conversa', 'antes de arquivar esta conversa') : s;
  }
  return { iniciais: iniciais, etiquetaDeEtapa: etiquetaDeEtapa, textoDaAba: textoDaAba, textoDoArquivar: textoDoArquivar, fraseDoSistema: fraseDoSistema, etiquetaOculta: etiquetaOculta, etiquetaDoEndereco: etiquetaDoEndereco, tituloDoMenu: tituloDoMenu, textoDoMenuPontos: textoDoMenuPontos };
`;

/** A cola com o DOM. Entra no MESMO bloco do modo: usa `visualWap()`. */
export const GLUE_RESTOS_JS = String.raw`
  var rxAtivo = false, rxNos = [], rxMarcas = [];
  function rxTexto(no, novo){
    var v = String(no.nodeValue), t = v.replace(/^\s+|\s+$/g, ''); if (!t || t === novo) return;
    if (no.__rxDepois === undefined || no.__rxDepois !== v) { no.__rxAntes = v; if (rxNos.indexOf(no) < 0) rxNos.push(no); }
    // função no replace: «$&» e afins no texto nunca viram padrão de troca
    no.__rxDepois = v.replace(t, function(){ return novo; }); no.nodeValue = no.__rxDepois;
  }
  function rxMarca(el){ if (el && el.setAttribute && !el.hasAttribute('data-dd-rx-oculto')) { el.setAttribute('data-dd-rx-oculto', ''); rxMarcas.push(el); } }
  function rxFolhas(raiz, f){
    if (!raiz) return;
    var w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT, null), n, l = [];
    while ((n = w.nextNode())) { if (n.parentElement && /^(SCRIPT|STYLE|NOSCRIPT)$/.test(n.parentElement.tagName)) continue; if (String(n.nodeValue).replace(/^\s+|\s+$/g, '')) l.push(n); }
    for (var i = 0; i < l.length; i++) f(l[i]);
  }
  // 2 e 1) as linhas de sistema do histórico
  function rxHistorico(){
    var bs = document.querySelectorAll('[data-bubble-name="activity"]'), i;
    for (i = 0; i < bs.length; i++) rxFolhas(bs[i], function(no){ var n = LRX.fraseDoSistema(no.nodeValue); if (n === '') { var lin = no.parentElement && no.parentElement.closest ? (no.parentElement.closest('[data-message-id]') || no.parentElement.closest('[data-bubble-name="activity"]')) : null; rxMarca(lin); return; } if (n !== String(no.nodeValue).replace(/^\s+|\s+$/g, '')) rxTexto(no, n); });
  }
  // 3) etiquetas técnicas: no menu ☰ (o endereço da etiqueta) e na ficha (o texto do chip)
  function rxDesmarca(el){
    if (!el || !el.hasAttribute || !el.hasAttribute('data-dd-rx-oculto')) return;
    el.removeAttribute('data-dd-rx-oculto'); var k = rxMarcas.indexOf(el); if (k >= 0) rxMarcas.splice(k, 1);
  }
  // RX_ESCONDE_ETAPAS (ligada por padrão; CHATWOOT_MENU_SEM_ETAPAS=0 desliga): as etiquetas «etapa-…» saem do ☰. É uma chave fixa, o código não confere conversa a conversa: foi ligada porque, medido em 21/12, nenhuma conversa aberta tinha etiqueta de etapa (a etapa vive no campo «etapa»). Se isso mudar, =0 volta a mostrar
  function rxEtiquetas(){
    var as = document.querySelectorAll('aside a[href*="/label/"], aside a[href*="labels/"]'), i, slug;
    for (i = 0; i < as.length; i++) { slug = LRX.etiquetaDoEndereco(as[i].getAttribute('href')); if (LRX.etiquetaOculta(slug) || (RX_ESCONDE_ETAPAS && LRX.etiquetaDeEtapa(slug))) rxMarca(as[i].closest('li') || as[i]); }
    // o grupo «Etiquetas» inteiro (título e seta) sai quando não sobrou nenhuma etiqueta à vista, e VOLTA quando aparece uma (etiqueta nova, ou a chave desligada): a marca é refeita a cada passada
    var gs = document.querySelectorAll('aside li[class*="group/sidebar-section"]'), g, ls, v, k;
    for (i = 0; i < gs.length; i++) {
      g = gs[i]; ls = g.querySelectorAll('a[href*="/label/"], a[href*="labels/"]');
      if (!ls.length || g.querySelectorAll('a').length !== ls.length) { rxDesmarca(g); continue; } // grupo com outro link (ex.: «Contatos») nunca some
      v = 0; for (k = 0; k < ls.length; k++) { var li = ls[k].closest('li'); if (!(li && li.hasAttribute('data-dd-rx-oculto'))) v++; }
      if (!v) rxMarca(g); else rxDesmarca(g);
    }
    var cs = document.querySelectorAll('.sidebar-labels-wrap .label');
    for (i = 0; i < cs.length; i++) if (LRX.etiquetaOculta(cs[i].textContent)) rxMarca(cs[i]);
  }
  // 8) a bolinha do avatar (lista, cabeçalho e ficha): as iniciais vêm do Chatwoot pegando o 1º caractere de cada palavra («L(»); aqui são refeitas pelo nome, só na tela
  // o nome vem SÓ do item a que o avatar pertence, pela forma do próprio item (nunca «o 1º nome que achar por perto»): na linha da lista o avatar é filho da linha; no cabeçalho, o pai do avatar também guarda o nome;
  // na ficha, o avô do avatar tem o título (h3). O avatar de outra pessoa (a atendente no botão «Agente atribuído», no balão ou no pé do menu) não casa com nenhum dos três e fica como está
  function rxNomeDoAvatar(s){
    var g = s.closest('[class*="group/avatar"]'), p1 = g && g.parentElement, p2 = p1 && p1.parentElement, h;
    if (!p1) return '';
    if (p2 && p2.matches && p2.matches('.relative.flex.items-start') && (h = p2.querySelector('h4.conversation--user'))) return h.textContent;
    if (p1.closest && p1.closest('[data-wap-cab]') && (h = p1.querySelector('span.text-sm.font-medium.truncate'))) return h.textContent;
    if (p2 && p2.matches && p2.matches('div.flex.flex-col.w-full.gap-2') && (h = p2.querySelector('h3'))) return h.textContent;
    return '';
  }
  function rxIniciais(){
    var ss = document.querySelectorAll('[class*="group/avatar"] span.select-none'), i;
    for (i = 0; i < ss.length; i++) {
      var nome = rxNomeDoAvatar(ss[i]), ini = nome ? LRX.iniciais(nome) : ''; if (!ini) continue;
      rxFolhas(ss[i], function(no){ if (String(no.nodeValue).replace(/^\s+|\s+$/g, '') !== ini) rxTexto(no, ini); });
    }
  }
  // 4) menu ☰: os títulos dos grupos e o código que o Chatwoot escreve ao lado do nome do número
  function rxMenu(){
    var ts = document.querySelectorAll('aside span.truncate'), i;
    for (i = 0; i < ts.length; i++) rxFolhas(ts[i], function(no){ var n = LRX.tituloDoMenu(no.nodeValue); if (n !== String(no.nodeValue).replace(/^\s+|\s+$/g, '')) rxTexto(no, n); });
    var ids = document.querySelectorAll('aside a[href*="/inbox/"] .text-n-slate-9');
    for (i = 0; i < ids.length; i++) rxMarca(ids[i]);
  }
  // 5) menu ⋮ do cabeçalho: só o texto dos itens
  function rxMenuPontos(){
    var is = document.querySelectorAll('.conversation-details-wrap .actions--container button span.truncate'), i;
    for (i = 0; i < is.length; i++) rxFolhas(is[i], function(no){ var n = LRX.textoDoMenuPontos(no.nodeValue); if (n !== String(no.nodeValue).replace(/^\s+|\s+$/g, '')) rxTexto(no, n); });
  }
  // 7) a aba «Mensagem Privada» da caixa de resposta vira «Nota interna»
  function rxAbas(){
    var bs = document.querySelectorAll('.reply-box > div:first-child > button'), i;
    for (i = 0; i < bs.length; i++) rxFolhas(bs[i], function(no){ var n = LRX.textoDaAba(no.nodeValue); if (n !== String(no.nodeValue).replace(/^\s+|\s+$/g, '')) rxTexto(no, n); });
  }
  // 1b) a janela que pede campo obrigatório antes de arquivar
  function rxJanelas(){
    var js = document.querySelectorAll('dialog, [role="dialog"]'), i;
    for (i = 0; i < js.length; i++) rxFolhas(js[i], function(no){ var n = LRX.textoDoArquivar(no.nodeValue); if (n !== String(no.nodeValue).replace(/^\s+|\s+$/g, '')) rxTexto(no, n); });
  }
  // 6) busca: o paciente é o título da linha; o número da conversa, o nome da caixa e o «De:» saem
  function rxBusca(){
    if (!/\/search(\/|$|\?)/.test(String(location.pathname))) return;
    var as = document.querySelectorAll('main a[href*="/conversations/"]'), i;
    for (i = 0; i < as.length; i++) {
      var caixa = as[i].firstElementChild, card = caixa && caixa.firstElementChild; if (!card || card.children.length < 2) continue;
      var topo = card.children[0], nome = card.children[1], h5 = nome.querySelector && nome.querySelector('h5'), de = h5 && h5.querySelector('span');
      if (!h5 || !de || !/^De:/.test(String(de.textContent).replace(/^\s+/, ''))) continue;
      if (!card.hasAttribute('data-dd-rx-busca')) { card.setAttribute('data-dd-rx-busca', ''); rxMarcas.push(card); }
      rxMarca(topo.firstElementChild); rxMarca(de);
    }
  }
  function limparRestos(){
    var i; for (i = 0; i < rxNos.length; i++) { var no = rxNos[i]; if (no.__rxAntes !== undefined && no.nodeValue === no.__rxDepois) no.nodeValue = no.__rxAntes; no.__rxAntes = undefined; no.__rxDepois = undefined; }
    rxNos = [];
    for (i = 0; i < rxMarcas.length; i++) { rxMarcas[i].removeAttribute('data-dd-rx-oculto'); rxMarcas[i].removeAttribute('data-dd-rx-busca'); }
    rxMarcas = [];
  }
  // o que o Chatwoot/Vue já tirou da tela não fica guardado
  function rxPoda(){
    var i, v = [], a = [];
    for (i = 0; i < rxNos.length; i++) if (rxNos[i].isConnected !== false) v.push(rxNos[i]);
    for (i = 0; i < rxMarcas.length; i++) if (rxMarcas[i].isConnected !== false) a.push(rxMarcas[i]);
    rxNos = v; rxMarcas = a;
  }
  function atualizarRestos(){
    if (!visualWap()) { if (rxAtivo) { rxAtivo = false; limparRestos(); } return; }
    rxAtivo = true;
    try { rxPoda(); } catch (e) {}
    try { rxHistorico(); } catch (e) {}
    try { rxEtiquetas(); } catch (e) {}
    try { rxMenu(); } catch (e) {}
    try { rxMenuPontos(); } catch (e) {}
    try { rxJanelas(); } catch (e) {}
    try { rxBusca(); } catch (e) {}
    try { rxAbas(); } catch (e) {}
    try { rxIniciais(); } catch (e) {}
  }
`;

/** O que entra no `menu.js` no lugar de `__RESTOS__`: as funções puras (`LRX`) e a cola com o DOM. */
export const logicaRestosJs = (escondeEtapas = false) => `var LRX = (function(){${LOGICA_RESTOS_JS}})(); var RX_ESCONDE_ETAPAS = ${escondeEtapas ? 'true' : 'false'};${GLUE_RESTOS_JS}`;
