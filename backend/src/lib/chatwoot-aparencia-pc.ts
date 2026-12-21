/**
 * Varredura do COMPUTADOR na aparência «WhatsApp Web» (08/12/2026, pedido do João: «tem muita coisa quebrada no front, principalmente no PC»).
 * Só vale com `html[data-dd-wap][data-dd-wa]` (a escolha «WhatsApp Web» ligada); sem ela nada muda.
 *
 *  1. caixa de resposta NÃO cresce quando perde o foco (o modo prendia o editor vazio em 48 px: 45 → 64 px a cada clique fora);
 *  2. painel do contato = 3ª coluna que EMPURRA a conversa (como o WhatsApp Web) a partir de 1100 px; abaixo disso segue gaveta;
 *  3. lista com largura de app (384–440 px) e cabeçalho de UMA linha em qualquer largura do computador;
 *  4. menu ⋮ por cima dos botões flutuantes e sem cortar o texto;
 *  5. (o conserto do menu «Arquivar ⌄» está no lote 3: só o botão principal ganha o rótulo)
 *  6. nota privada tem cara de nota (âmbar, «Nota interna — só a equipe vê»);
 *  8. seletor de emoji em português e dentro da coluna da conversa;
 *  9. atributos do Kommo, na página Contatos E no painel da conversa: rótulo legível («Criado em») e data dd/mm/aaaa quando vem número (10 ou 13 dígitos) EM CAMPO DE DATA (telefone nunca);
 * 11. «Aplicar / Limpar / Adicionar filtro» com cara de botão;
 * 13. sem a bolinha «•» solta no título do cabeçalho.
 *
 * Quase só leitura do Chatwoot: o JS marca atributos `data-pc-*` e o CSS mostra o texto novo (`::after{content:attr(...)}`); nenhum texto do Vue é reescrito. Exceções: o `title` da dica «Kommo: …» no rótulo do atributo (`pcTitulo`) e o `aria-label` e o `title` do botão «Arquivar» compacto (só o ícone); o JS grava e depois remove todos eles.
 * Sem observador, timer, ouvinte novo no documento nem innerHTML.
 */
const P = 'html[data-dd-wap][data-dd-wa]';
const D = `${P}[data-wap-escuro]`;

export const CSS_PC = `
/* 1. a caixa de resposta fica do mesmo tamanho com ou sem foco (o modo prendia o editor vazio sem foco em 48 px) */
${P} .resizable-editor-wrapper:not(:focus-within):has(.ProseMirror>p.empty-node:only-child) :is(.resizable-editor-body,.resizable-editor-split){height:auto!important}

/* 1b. o texto fica no centro da pílula (no celular a pílula tem 48 px e o texto ficava colado em cima, 10 px acima do centro dos ícones) */
${P} .reply-box__top .editor-mount,${P} .reply-box__top .ProseMirror-menubar-wrapper{justify-content:center}

/* 2. painel do contato: 3ª coluna que empurra a conversa (WhatsApp Web). Abaixo de 1100 px continua gaveta por cima */
@media (min-width:1100px){
${P} .conversation-details-wrap~div.fixed,${P} .conversation-details-wrap~div[class*="transition-transform"]{position:static!important;flex:0 0 360px;width:360px!important;min-width:360px!important;max-width:360px!important;height:auto!important;box-shadow:none!important;border-left:1px solid #d1d7db}
${D} .conversation-details-wrap~div.fixed,${D} .conversation-details-wrap~div[class*="transition-transform"]{border-left-color:#2a3942!important}
}

/* 3. lista com largura de app: 30 % da janela, entre 384 e 440 px (576 px em 1920 comia a conversa) */
@media (min-width:768px){
${P}:not([data-dd-wa-exp]) .conversations-list-wrap{width:clamp(384px,30vw,440px)!important;min-width:384px!important}
}

/* 3b. cabeçalho numa linha só no computador («not all and (min-width:1280px)» pega também 1279,3 px de zoom, que um corte em 1279 px deixaria sem regra): abaixo de 1280 px o Chatwoot o empilha em 2 linhas (nome em cima, «Arquivar» embaixo) */
@media (min-width:768px){
@media not all and (min-width:1280px){
${P} .conversation-details-wrap>div:has(.actions--container):not([data-dd-sofia-barra]):not([data-dd-pausar]){flex-direction:row!important;align-items:center!important;height:64px!important;min-height:64px!important;gap:8px!important}
${P} .conversation-details-wrap>div:has(.actions--container):not([data-dd-sofia-barra]):not([data-dd-pausar])>div:first-child{width:auto!important;flex:1 1 0!important;min-width:0!important}
${P} .conversation-details-wrap>div:has(.actions--container):not([data-dd-sofia-barra]):not([data-dd-pausar])>div:nth-child(2){flex:none!important;width:auto!important;justify-content:flex-end!important}
}
}
/* 3c. conversa estreita (até 800 px: janela pequena ou painel do contato aberto): «Arquivar» vira só o ícone (também com os botões em linha própria: o rótulo espremia o nome); «Tarefas» e o valor da etapa, na barra que sobe */
${P}[data-dd-wa-cab-compacto] .resolve-actions[data-wap-arq] > div > button:first-of-type > span.truncate{display:none!important}
${P}[data-dd-wa-cab-compacto] .resolve-actions[data-wap-arq] > div > button:first-of-type{padding-inline:10px!important}
${P}[data-dd-wa-cab-compacto]:not([data-dd-wa-cab-linha]) .conversation-details-wrap>div.border-b.h-10 li a{font-size:0!important;gap:0!important;padding:0 10px!important}
${P}[data-dd-wa-cab-compacto]:not([data-dd-wa-cab-linha]) .conversation-details-wrap>div.border-b.h-10 li a *{font-size:0!important}
${P}[data-dd-wa-cab-compacto]:not([data-dd-wa-cab-linha]) .conversation-details-wrap>div.border-b.h-10 li a [class*="i-"]{font-size:16px!important}
/* o valor da etapa fica à vista também com a ficha aberta (21/12, 10 de 10: o topo dizia só «Etapa ▾»): em reticências se o nome for longo */
${P}[data-dd-wa-cab-compacto]:not([data-dd-wa-cab-linha]) [data-dd-wa-etapa]>button.abre .v{display:inline-block;max-width:84px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:bottom}
/* conversa de menos de 360 px (janela pequena com lista e painel): o avatar sai do cabeçalho para o nome caber */
${P}[data-dd-wa-cab-estreito] [data-wap-cab] [class*="group/avatar"]{display:none!important}
/* só enquanto a lupa da pesquisa não existe: com ela, quem manda no recuo é a medida (--dd-wa-lupa-dir, chatwoot-aparencia-pesquisa.ts); um 136 px fixo com !important a cobria («Tarefas» por cima da lupa) */
${P}[data-dd-wa-cab-compacto]:not([data-dd-wa-cab-linha]) .conversation-details-wrap:not(:has([data-wap-lupa]))>div.border-b.h-10{right:136px!important}

/* 4. menu ⋮ do cabeçalho: por cima dos botões flutuantes e sem cortar «Enviar transcrição» */
${P} .conversation-details-wrap .relative.group > div.absolute.z-50{z-index:70!important;width:max-content!important;max-width:min(320px,calc(100vw - 24px))}
${P} .conversation-details-wrap .relative.group > div.absolute.z-50 button{white-space:nowrap}

/* 6. nota interna: âmbar e com texto próprio, para não confundir com uma resposta ao paciente */
${P} .reply-box.is-private .reply-box__top,${P} .reply-box.is-private:not(:has(.reply-box__top .cursor-not-allowed)) .left-wrap > *{background:#fff3c4!important}
${P} .reply-box.is-private .reply-box__top .input:not(.cursor-not-allowed) .ProseMirror p.empty-node::before{content:"Nota interna — só a equipe vê"!important;color:#6b5a13!important}
${D} .reply-box.is-private .reply-box__top,${D} .reply-box.is-private:not(:has(.reply-box__top .cursor-not-allowed)) .left-wrap > *{background:#3b3419!important}
/* COMPUTADOR (≥ 768 px): a nota é UMA pílula âmbar, como a branca do «Responder». A metade da esquerda é a própria .left-wrap (branca com raio no visual WA) e os botões ficam transparentes em cima dela (11/12, João: cada botão pintado sozinho virava um bloquinho âmbar com branco em volta). A área de soltar arquivo (.fixed) fica como é. */
/* No CELULAR a .left-wrap é display:contents (aparencia-wa, @media max-width:767px) e não desenha fundo: lá quem pinta a pílula são os filhos, e vale a regra de cima (sênior, 11/12: sem o media os botões viravam buracos transparentes). */
@media (min-width:768px){
${P} .reply-box.is-private:not(:has(.reply-box__top .cursor-not-allowed)) .left-wrap{background:#fff3c4!important}
${P} .reply-box.is-private:not(:has(.reply-box__top .cursor-not-allowed)) .left-wrap > :not(.fixed){background:transparent!important}
${D} .reply-box.is-private:not(:has(.reply-box__top .cursor-not-allowed)) .left-wrap{background:#3b3419!important}
${D} .reply-box.is-private:not(:has(.reply-box__top .cursor-not-allowed)) .left-wrap > :not(.fixed){background:transparent!important}
}
${D} .reply-box.is-private .reply-box__top .input:not(.cursor-not-allowed) .ProseMirror p.empty-node::before{color:#d9c77a!important}

/* 8. seletor de emoji dentro da coluna da conversa: no Chatwoot 4.19.1 ele é filho direto de .reply-box__top (não de .left-wrap) e nasce com left:-20rem / bottom:-2.5rem e sem largura. .reply-box__top começa ~102 px DENTRO da pílula (depois dos botões de emoji e de anexo) e é quem o ancora: com left:0 a janela nascia 102 px à direita da borda e o max-width:100% a espremia (medido em produção: 151 px a 768 px, 123 px a 1100 px com painel, emojis sobrepostos). Agora, só enquanto a janela está aberta, .reply-box__top deixa de ser a referência (position:static) e quem ancora é a própria .reply-box: left:0 = borda esquerda da pílula, ACIMA dela, largura = a MENOR entre 22 rem e a pílula, sem piso: onde a pílula é estreita a janela a acompanha (medido: 319 px a 768 px e 291 px a 1100 px com painel, 10 colunas sem sobreposição). O min-width:min(17rem,100%) é só cinto e nunca age (a largura já é pelo menos isso), não é um piso. Computador, a partir de 768 px: no celular o do Chatwoot já cabe (208 px dentro da tela) e ali não se mexe */
@media (min-width:768px){
${P} .reply-box__top:has(> .emoji-dialog){position:static!important}
${P} .reply-box .emoji-dialog{width:22rem!important;max-width:100%;min-width:min(17rem,100%);height:auto!important;left:0!important;right:auto!important;top:auto!important;bottom:calc(100% + 8px)!important;align-self:auto!important;padding:0!important;background:var(--wa-fundo-emoji,#fff)!important;border-radius:16px!important}
${D} .reply-box .emoji-dialog{background:#202c33!important}
}

/* 9. atributos do Kommo no painel do contato: rótulo e valor legíveis (o texto original fica, só sem aparecer) */
${P} [data-pc-rotulo]{font-size:0!important}
${P} [data-pc-rotulo]::after{content:attr(data-pc-rotulo);font-size:14px;font-weight:500}
${P} [data-pc-valor]{font-size:0!important}
${P} [data-pc-valor]::after{content:attr(data-pc-valor);font-size:14px}

/* 10. «Respondendo a»: a citação fica em cima, na largura toda; texto e ícones na linha de baixo, no mesmo centro (a citação ao lado do texto empurrava tudo) */
${P} .reply-box__top .ProseMirror p + p{margin-top:8px!important}
${P} .reply-box__top:has(> .reply-editor){flex-wrap:wrap!important;align-items:stretch!important;row-gap:2px;padding-top:6px!important}
${P} .reply-box__top > .reply-editor{flex:0 0 100%!important;width:100%!important;order:-1;margin:0!important;background:#f0f2f5!important;border-left:4px solid #06cf9c!important;border-radius:8px!important;padding:6px 4px 6px 10px!important;color:#54656f!important}
${D} .reply-box__top > .reply-editor{background:#111b21!important;color:#aebac1!important}
${P} .reply-box__top:has(> .reply-editor) > .input{flex:1 1 100%!important}
/* computador: ícones e «enviar» ficam a 24 px da borda de baixo (padding-bottom de 4 px da .left-wrap + botão de 40 px); a linha do texto da citação tem 32 px + 8 px do preenchimento = o mesmo centro */
@media not all and (max-width:767px){
${P} .reply-box__top:has(> .reply-editor) > .input{min-height:32px!important;display:block!important;box-sizing:border-box!important;padding-block:4.5px!important}
}
/* celular com citação: a pílula tem a citação em cima e o texto embaixo; os ícones da esquerda e o enviar ficam no centro da linha do texto (±4 px), não da pílula inteira */
@media (max-width:767px){
${P} .reply-box:not(:has(.reply-box__top .cursor-not-allowed)) > .reply-box__top:has(> .reply-editor){padding-top:6px!important}
${P} .reply-box:not(:has(.reply-box__top .cursor-not-allowed)):has(.reply-box__top > .reply-editor) .left-wrap > :first-child{align-items:flex-end!important;padding-bottom:17px!important}
${P} .reply-box:not(:has(.reply-box__top .cursor-not-allowed)):has(.reply-box__top > .reply-editor) .left-wrap > :is(.file-uploads,[data-dd-wa-modelo-nativo]){display:flex!important;align-items:flex-end!important;padding-bottom:4px!important}
${P} .reply-box:not(:has(.reply-box__top .cursor-not-allowed)):has(.reply-box__top > .reply-editor) .right-wrap{align-items:flex-end!important}
}

/* 11. filtro da lista: os botões do popup têm cara de botão (a regra dos ícones do topo os deixava transparentes) */
${P} .conversations-list-wrap div.z-40.overflow-visible button.bg-n-brand{background:#008069!important;color:#fff!important;font-weight:500}
${P} .conversations-list-wrap div.z-40.overflow-visible button.bg-n-brand:hover{background:#006e5a!important}
${P} .conversations-list-wrap div.z-40.overflow-visible button[class*="bg-n-slate-9/10"]{background:#f0f2f5!important;color:#111b21!important}
${P} .conversations-list-wrap div.z-40.overflow-visible button[class*="text-n-blue-11"]{color:#008069!important;font-weight:500}
${D} .conversations-list-wrap div.z-40.overflow-visible button[class*="bg-n-slate-9/10"]{background:#2a3942!important;color:#e9edef!important}
${D} .conversations-list-wrap div.z-40.overflow-visible button[class*="text-n-blue-11"]{color:#00a884!important}

/* 8b. categorias do emoji em português (o texto original fica, sem aparecer) */
${P} .emoji-dialog h5[data-pc-cat]{font-size:0!important}
${P} .emoji-dialog h5[data-pc-cat]::after{content:attr(data-pc-cat);font-size:11px;letter-spacing:.04em;text-transform:uppercase}

/* 13. sem a bolinha solta do título («#938 •» some inteiro) */
${P} .conversation--header--actions > button:first-child + span:not([data-dd-wa-consulta]){display:none!important}
`.trim();

/** Funções puras (testadas com `new Function`; no navegador entram no MESMO bloco do modo, como `LPC`). */
export const LOGICA_PC_JS = String.raw`
  // «Kommo: criado_em» → «Criado em»; «Kommo: no de mensagens trocadas» → «Nº de mensagens trocadas»; fora do padrão «Kommo: …» devolve ''
  function rotuloDe(txt){
    var t = String(txt == null ? '' : txt).replace(/^\s+|\s+$/g, '');
    var m = /^Kommo:\s*(.+)$/i.exec(t); if (!m) return '';
    var r = m[1].replace(/_/g, ' ').replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
    r = r.replace(/^no de /i, 'nº de ').replace(/^id /i, 'ID ').replace(/ qtd$/i, ' (qtd)');
    return r.charAt(0).toUpperCase() + r.slice(1);
  }
  function dois(n){ return (n < 10 ? '0' : '') + n; }
  // número de 10 dígitos = segundos; 13 = milissegundos (de 2001 a 2286). Qualquer outra coisa (inclusive «28/05/2026») não é mexida: devolve ''
  function dataDe(txt){
    var t = String(txt == null ? '' : txt).replace(/^\s+|\s+$/g, '');
    if (!/^\d{10}$|^\d{13}$/.test(t)) return '';
    var ms = t.length === 13 ? Number(t) : Number(t) * 1000;
    // o horário do Brasil (UTC-3, sem horário de verão desde 2019): a data não pode mudar conforme o fuso do computador
    var b = new Date(ms - 3 * 3600 * 1000);
    return dois(b.getUTCDate()) + '/' + dois(b.getUTCMonth() + 1) + '/' + b.getUTCFullYear();
  }
  // só o rótulo de um campo DE DATA («Criado em», «Atualizado em», «Data da perda»…) autoriza formatar o valor: um telefone de 13 dígitos (5511987654321) ou de 10 (1133224455) também parece carimbo de tempo
  function campoDeData(rotulo){
    var r = String(rotulo == null ? '' : rotulo).toLowerCase().replace(/^\s+|\s+$/g, '');
    return /(^|\s)(criad[oa]|atualizad[oa]|modificad[oa]|data|dt)(\s|$)/.test(r);
  }
  // categorias do seletor de emoji (o Chatwoot as manda em inglês)
  var CATEGORIAS = { 'smileys & emotion': 'Carinhas e emoções', 'people & body': 'Pessoas e corpo', 'animals & nature': 'Animais e natureza', 'food & drink': 'Comidas e bebidas', 'travel & places': 'Viagens e lugares', 'activities': 'Atividades', 'objects': 'Objetos', 'symbols': 'Símbolos', 'flags': 'Bandeiras', 'frequently used': 'Mais usados', 'recent': 'Recentes', 'search results': 'Resultados' };
  function categoriaDe(txt){
    var t = String(txt == null ? '' : txt).replace(/^\s+|\s+$/g, '').toLowerCase();
    return Object.prototype.hasOwnProperty.call(CATEGORIAS, t) ? CATEGORIAS[t] : '';
  }
  return { rotuloDe: rotuloDe, dataDe: dataDe, campoDeData: campoDeData, categoriaDe: categoriaDe };
`;

/**
 * A cola com o DOM. Entra no MESMO bloco do modo (`__PC__`), por isso usa `visualWap()`. Só marca atributos `data-pc-*` (o CSS escreve o texto novo) e os remove quando a
 * aparência desliga; os atributos do Chatwoot que ela grava são o `title` do rótulo do atributo (`pcTitulo`) e o nome acessível do «Arquivar» compacto (`aria-label` e `title`), cada um gravado uma vez e removido ao sair do caso, ao trocar o rótulo do botão ou ao desligar. Nenhum texto do Chatwoot é alterado, nenhuma gravação no servidor, nenhum observador, nenhum timer, nenhum ouvinte novo no documento, nada de innerHTML.
 */
export const GLUE_PC_JS = String.raw`
  var pcAtivo = false;
  function pcMarca(e, a, v){ if (v) { if (e.getAttribute(a) !== v) e.setAttribute(a, v); } else if (e.hasAttribute(a)) e.removeAttribute(a); }
  function pcTodos(sel, f){ var ns = document.querySelectorAll(sel); for (var i = 0; i < ns.length; i++) f(ns[i]); }
  // dois lugares: a página Contatos (div.group/attribute: [rótulo span.font-medium] [valor span.text-sm]) e o painel da CONVERSA (components/CustomAttribute.vue do Chatwoot 4.19.1:
  // div.px-4.py-3 > h4 span.font-medium [rótulo] + div.flex.group > p [valor]). O valor só é formatado quando o RÓTULO é de campo de data
  // só o 1º nó de texto: o <span> do rótulo também leva o balão da descrição do atributo (HelperTextPopup), que não pode grudar no nome («Criado em<descrição>»)
  function pcTexto(r){ for (var n = r.firstChild; n; n = n.nextSibling) if (n.nodeType === 3 && /\S/.test(n.nodeValue)) return n.nodeValue; return r.textContent; }
  function pcTitulo(r, novo){
    var t = String(pcTexto(r)).replace(/^\s+|\s+$/g, '');
    if (novo) { if (r.getAttribute('data-pc-titulo') !== t) { r.setAttribute('data-pc-titulo', t); r.setAttribute('title', t); } }
    else if (r.hasAttribute('data-pc-titulo')) { if (r.getAttribute('title') === r.getAttribute('data-pc-titulo')) r.removeAttribute('title'); r.removeAttribute('data-pc-titulo'); }
  }
  function pcLinha(r, v){
    var novo = r ? LPC.rotuloDe(pcTexto(r)) : '';
    if (r) { pcMarca(r, 'data-pc-rotulo', novo); pcTitulo(r, novo); }
    if (v) pcMarca(v, 'data-pc-valor', novo && LPC.campoDeData(novo) ? LPC.dataDe(v.textContent) : '');
  }
  function pcAtributos(){
    pcTodos('div.group\\/attribute', function(linha){ pcLinha(linha.querySelector('span.font-medium'), linha.querySelector('span.min-w-0.text-sm')); });
    pcTodos('.px-4.py-3 > .flex.items-center > h4 span.font-medium', function(r){ var c = r.closest('.px-4.py-3'); pcLinha(r, c && c.querySelector(':scope > div > .flex.group > p')); });
  }
  function pcEmoji(){
    pcTodos('.emoji-dialog h5', function(h){ pcMarca(h, 'data-pc-cat', LPC.categoriaDe(h.textContent)); });
  }
  // o botão sempre tem o nome do que ele FAZ: o texto de dentro é do Chatwoot («Resolver»/«Reabrir») e o que se vê é «Arquivar»/«Desarquivar» (CSS), então o leitor de tela lia o nome velho.
  // O nome (aria-label) vale em qualquer largura; a dica (title) só no compacto, onde o texto some e fica o ícone. O rótulo vem do que o lote 3 já decidiu (data-wap-arq: arq/des)
  function pcArquivar(){
    var compacto = document.documentElement.hasAttribute('data-dd-wa-cab-compacto');
    pcTodos('.resolve-actions[data-wap-arq]', function(ra){
      var b = ra.querySelector(':scope > div > button:first-of-type'); if (!b) return;
      var t = ra.getAttribute('data-wap-arq') === 'des' ? 'Desarquivar' : 'Arquivar';
      pcMarca(b, 'data-pc-arq', t); pcMarca(b, 'aria-label', t + ' a conversa'); pcMarca(b, 'title', compacto ? t : '');
    });
    // o Vue reaproveita o botão para outro rótulo: o lote 3 tira data-wap-arq da .resolve-actions e o laço acima não a alcança mais, então o nome velho ficaria num botão que já não é o «Arquivar»
    pcTodos('[data-pc-arq]', function(b){
      var ra = b.closest('.resolve-actions');
      if (!ra || !ra.hasAttribute('data-wap-arq')) { b.removeAttribute('data-pc-arq'); b.removeAttribute('aria-label'); b.removeAttribute('title'); }
    });
  }
  function limparPc(){
    pcTodos('[data-pc-arq]', function(e){ e.removeAttribute('data-pc-arq'); e.removeAttribute('aria-label'); e.removeAttribute('title'); });
    pcTodos('[data-pc-rotulo]', function(e){ e.removeAttribute('data-pc-rotulo'); });
    pcTodos('[data-pc-titulo]', function(e){ if (e.getAttribute('title') === e.getAttribute('data-pc-titulo')) e.removeAttribute('title'); e.removeAttribute('data-pc-titulo'); });
    pcTodos('[data-pc-valor]', function(e){ e.removeAttribute('data-pc-valor'); });
    pcTodos('[data-pc-cat]', function(e){ e.removeAttribute('data-pc-cat'); });
  }
  function atualizarPc(){
    if (!visualWap()) { if (pcAtivo) { pcAtivo = false; limparPc(); } return; }
    pcAtivo = true;
    try { pcAtributos(); } catch (e) {}
    try { pcEmoji(); } catch (e) {}
    try { pcArquivar(); } catch (e) {}
  }
`;

/** O que entra no `menu.js` no lugar de `__PC__`: as funções puras (`LPC`) e a cola com o DOM. */
// «LPC», não «LP»: a pesquisa (chatwoot-aparencia-pesquisa.ts) também declara `var LP` no mesmo escopo do modo e sobrescreveria esta — os atributos data-pc-* nunca nasceriam (o try/catch do laço engoliria o erro)
export const logicaPcJs = () => `var LPC = (function(){${LOGICA_PC_JS}})();\n${GLUE_PC_JS}`;
