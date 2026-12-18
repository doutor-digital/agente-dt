/**
 * Aparência «WhatsApp Web» — FAIXA «CONSULTA HOJE / AMANHÃ» (aprovada pelo João em 11/12/2026: consulta.js).
 *
 * Logo abaixo do cabeçalho da conversa (irmã de `.conversation-details-wrap > :first-child`): «Consulta hoje às 14:30 · categoria · [Confirmou] · em 2 h 10 min».
 * Só aparece quando `data_consulta` é hoje ou amanhã E a `situacao_consulta` NÃO é Atendido, Não compareceu, Desmarcado nem Remarcado.
 * Cores: verde = hoje; âmbar = a hora de hoje já passou. «Confirmou» / «Não confirmou» vem da situação. O tempo é recontado a cada passada (no máximo a cada 5 min de diferença).
 * Esconde o chip «📅 data» que o modo já põe embaixo do nome (`html:has(#dd-cs) .conversation--header--actions [data-dd-wa-consulta]`, só o do cabeçalho), para a data não aparecer duas vezes.
 * Passo «confirmar» (consulta de amanhã): a faixa de passos do modo (`[data-dd-passo="confirmar"]`) mostraria a MESMA informação; então o botão «Confirmar» mora aqui, à direita, e a linha repetida some da faixa de passos
 * (`html:has(#dd-cs .dd-cs-conf)`: some SÓ quando o botão existe de fato aqui, senão a faixa de passos segue como era). O botão não tem lógica própria: clica o botão «Confirmar» da faixa de passos (a mesma ação: texto na caixa, nunca envia).
 * Painel estreito (`html[data-dd-painel="estreito"]`, marca do PR 1): some a categoria e o tempo vira a forma curta («9h26»).
 * LINHA ÚNICA (aprovada pelo João em 11/12/2026: linha-unica.js): com o botão «Confirmar» na faixa e a linha da Sofia sem outra frase, as duas viram UMA linha de 42 px: à esquerda «Consulta amanhã · Avaliação · Não confirmou [Confirmar]»,
 * à direita o estado da Sofia e «Pausar a Sofia». A estrutura é CSS: a linha da Sofia sobe sobre a faixa (margem negativa, fundo transparente com !important porque o visual «WhatsApp Web» e o tema escuro pintam essa linha com !important; só os botões recebem clique) e a faixa reserva a largura dela (`--dd-um-dir`).
 * Quem decide se CABE é `csAjustar` (mede uma vez por mudança, nunca em laço): `data-um="1"` (cheio), `data-um="mini"` (a Sofia só com o ícone; o title e o aria-label seguem) ou sem a marca (volta às duas linhas de sempre).
 * Só no tema claro (`:not([data-wap-escuro])`; a faixa não tem cores do tema escuro). Detalhe aberto da Sofia («▾ ver detalhes»), pergunta «Pausar?», resultado e erro também desfazem a linha única, no próprio CSS (`:not([data-dd-aberto])`, `[data-dd-passo-on]`).
 *
 * Só LÊ os campos da conversa aberta (`chatComSobre`): nada é gravado, nenhuma rede. Uma faixa só: sobra de reaplicação é removida. Texto de dado só por `textContent`.
 */
const P = 'html[data-dd-wap][data-dd-wa]';
const CAL = "<rect x='3' y='4' width='18' height='18' rx='2'/><path d='M16 2v4M8 2v4M3 10h18'/><path d='m9 16 2 2 4-4'/>";
const ico = (cor: string) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='18' height='18' viewBox='0 0 24 24' fill='none' stroke='${cor}' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'>${CAL}</svg>`)}")`;

// A linha única só vale com TUDO isto junto (o CSS confere sozinho, mesmo antes da próxima passada do JS): a marca `data-um` na faixa, o botão «Confirmar» nela e, logo depois dela, a linha da Sofia com o passo «confirmar»,
// sem pergunta/resultado/erro (`data-dd-passo-on`) e com o detalhe fechado. Faltou qualquer um: as duas linhas de sempre.
// Também não com o «⤢ Ampliar» (`data-dd-wa-amplo`) nem com a linha da Sofia escondida (`data-wap-escondida`): ali a linha da Sofia não aparece, e a faixa sozinha não pode reservar o lado dela.
const PC = `${P}:not([data-wap-escuro]):not([data-dd-wa-amplo])`; // só no tema claro: a faixa da consulta não tem cores do tema escuro (texto claro da Sofia sobre fundo branco ficaria ilegível)
const UM_FAIXA = `${PC} #dd-cs[data-um]:has(.dd-cs-conf):has(+[data-dd-pausar][data-dd-passo-on]:not([data-dd-aberto]):not([data-wap-escondida]) [data-dd-passo="confirmar"])`;
const UM_LINHA = `${PC} #dd-cs[data-um]:has(.dd-cs-conf)+[data-dd-pausar][data-dd-passo-on]:not([data-dd-aberto]):not([data-wap-escondida]):has([data-dd-passo="confirmar"])`;

export const CSS_CONSULTA = `
${P} #dd-cs{flex:0 0 auto;display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;box-sizing:border-box;min-height:42px;padding:6px 16px 6px 46px;border-bottom:1px solid #e9edef;background:#fff ${ico('#54656f')} 18px center/18px no-repeat;color:#3b4a54;font-family:var(--dd-wa-fonte);font-size:13.5px;line-height:18px}
${P} #dd-cs[data-q="hoje"]{background-image:${ico('#00a884')};box-shadow:inset 3px 0 0 #00a884}
${P} #dd-cs[data-q="passou"]{background-image:${ico('#b7791f')};box-shadow:inset 3px 0 0 #e9a23b}
${P}:has(#dd-cs) .conversation--header--actions [data-dd-wa-consulta]{display:none!important}
${P}:has(#dd-cs) .conversation--header--actions [data-dd-wa-sit-pilula]{display:none!important}
${P} #dd-cs b{font-weight:600;color:#111b21}
${P} #dd-cs .cat{color:#667781}
${P} #dd-cs .sit{display:inline-flex;align-items:center;height:20px;padding:0 8px;border-radius:10px;background:#e7f8f2;color:#00664f;font-size:12px;font-weight:600}
${P} #dd-cs .sit[data-s="Agendado"]{background:#f0f2f5;color:#54656f}
${P} #dd-cs .rel{margin-left:auto;color:#667781;font-size:12.5px;white-space:nowrap;font-variant-numeric:tabular-nums}
${P} #dd-cs[data-q="hoje"] .rel{color:#006b57;font-weight:600}
${P} #dd-cs[data-q="passou"] .rel{color:#8a5200;font-weight:600}
${P} #dd-cs .dd-cs-conf{flex:none;margin-inline-start:auto;height:24px;padding:0 10px;border:1px solid var(--dd-wa-verde-texto,#15603e);border-radius:8px;background:transparent;color:var(--dd-wa-verde-texto,#15603e);font:600 12px/22px var(--dd-wa-fonte);cursor:pointer;white-space:nowrap;box-shadow:none}
${P} #dd-cs .dd-cs-conf:hover:not(:disabled){background:var(--dd-wa-verde-hover,#e7f3ec)}
${P} #dd-cs .dd-cs-conf:focus-visible{outline:2px solid var(--dd-wa-foco,#00a884);outline-offset:2px}
${P}:has(#dd-cs .dd-cs-conf) [data-dd-passo="confirmar"] .lado{display:none}
${P}:has(#dd-cs .dd-cs-conf) [data-dd-passo="confirmar"]{flex:1 1 auto;min-width:auto}
${P}[data-dd-painel="estreito"] #dd-cs .cat{display:none}
${P}[data-dd-painel="estreito"] #dd-cs .rel{font-size:0}
${P}[data-dd-painel="estreito"] #dd-cs .rel::after{content:attr(data-curto);font-size:12.5px}
${UM_FAIXA}{flex-wrap:nowrap;height:42px;padding-right:var(--dd-um-dir,0px)}
${UM_FAIXA}>span:first-child{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
${UM_FAIXA}>.sit,${UM_FAIXA}>.dd-cs-conf{flex:none;margin-inline-start:0}
${UM_LINHA}{flex:none;flex-wrap:nowrap;box-sizing:border-box;height:42px;margin-top:-42px;padding-top:0;padding-bottom:0;border:0!important;background:transparent!important;box-shadow:none!important;position:relative;z-index:2;pointer-events:none}
${UM_LINHA} button{pointer-events:auto}
${UM_LINHA}>[data-dd-passo]{flex:1 1 auto;min-width:0;justify-content:flex-end}
${UM_LINHA}>[data-dd-passo] button.sofia{margin-inline-start:0;min-height:0}
${UM_LINHA}>.dd-bts{margin-inline-start:0;flex-wrap:nowrap}
${PC} #dd-cs[data-um="mini"]:has(.dd-cs-conf)+[data-dd-pausar][data-dd-passo-on]:not([data-dd-aberto]):has([data-dd-passo="confirmar"]) button.sofia .rot{display:none}
`.trim();

/**
 * Funções puras da faixa (testadas com `new Function`; no navegador entram no MESMO bloco do modo, como `LCS`). Nada aqui toca o DOM.
 *  - dados(attrs, agora, norm): { qd: 'hoje'|'amanhã', hr, min, cat, sit } ou null quando não há faixa; `norm` é a LOGICA.horaNormal do CRM enxuto (hora em qualquer formato → HH:MM);
 *  - relativo(min): «em 2 h 10 min» / «passou há 15 min»; curto(min): «2h10» / «há 15 min»;
 *  - classe(d): 'hoje' | 'passou' | 'amanha'; assinatura(id, d): muda quando é preciso refazer a faixa;
 *  - modoLinha(larg, esq, cheio, mini): '1' | 'mini' | '' (a linha única cabe inteira, sem o rótulo da Sofia, ou não cabe).
 */
export const LOGICA_CONSULTA_JS = String.raw`
  // compara sem acento e sem maiúscula: «não compareceu», «NAO COMPARECEU» e «Não compareceu» são a mesma coisa
  function sem(t){ return String(t == null ? '' : t).toLowerCase().replace(/[áàâãä]/g, 'a').replace(/[éèêë]/g, 'e').replace(/[íìîï]/g, 'i').replace(/[óòôõö]/g, 'o').replace(/[úùûü]/g, 'u').replace(/ç/g, 'c').replace(/\s+/g, ' ').trim(); }
  var FIM = ['Atendido', 'Não compareceu', 'Desmarcado', 'Remarcado'].map(sem);
  var SIT = { Confirmado: 'Confirmou', Agendado: 'Não confirmou' };
  function pad2(n){ return (n < 10 ? '0' : '') + n; }
  function iso(d){ return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function dados(a, agora, norm){
    a = a || {};
    var dc = String(a.data_consulta || '').slice(0, 10); if (!dc) return null;
    if (FIM.indexOf(sem(a.situacao_consulta)) >= 0) return null;
    var hoje = new Date(agora), am = new Date(agora); am.setDate(am.getDate() + 1);
    var qd = dc === iso(hoje) ? 'hoje' : dc === iso(am) ? 'amanhã' : null; if (!qd) return null;
    var hr = norm ? norm(a.hora_consulta) : ''; // «9h», «9h30», «09:30» e «9:30» chegam aqui como HH:MM (a função do CRM enxuto)
    var min = null;
    if (hr) { var p = hr.split(':'), alvo = new Date(agora); if (qd === 'amanhã') alvo.setDate(alvo.getDate() + 1); alvo.setHours(Number(p[0]), Number(p[1]), 0, 0); min = Math.round((alvo.getTime() - agora) / 60000); }
    return { qd: qd, hr: hr, min: min, cat: a.categoria_consulta || '', sit: a.situacao_consulta || '' };
  }
  function relativo(min){
    var a = Math.abs(min), h = Math.floor(a / 60), m = a % 60, t = h ? h + ' h' + (m ? ' ' + m + ' min' : '') : m + ' min';
    return min >= 0 ? 'em ' + t : 'passou há ' + t;
  }
  function curto(min){ var a = Math.abs(min); return (min < 0 ? 'há ' : '') + (a >= 60 ? Math.floor(a / 60) + 'h' + pad2(a % 60) : a + ' min'); }
  function classe(d){ return d.qd === 'hoje' ? (d.min != null && d.min < 0 ? 'passou' : 'hoje') : 'amanha'; }
  function assinatura(id, d){ return [id, classe(d), d.hr, d.cat, d.sit, d.min == null ? '' : Math.floor(d.min / 5)].join('|'); }
  // linha única: larg = largura da faixa; esq = o mínimo que o lado esquerdo precisa (ícone + texto no mínimo + selo + botão); cheio / mini = largura do lado direito com o rótulo «Sofia respondendo» / só com o ícone.
  // '1' (cabe inteiro), 'mini' (cabe sem o rótulo) ou '' (não cabe: as duas linhas de sempre). 16 px de respiro entre os dois lados.
  function modoLinha(larg, esq, cheio, mini){
    if (!(larg > 0)) return '';
    if (esq + cheio + 16 <= larg) return '1';
    if (esq + mini + 16 <= larg) return 'mini';
    return '';
  }
  return { dados: dados, relativo: relativo, curto: curto, classe: classe, assinatura: assinatura, modoLinha: modoLinha, SIT: SIT };
`;

/**
 * A cola com o DOM. Entra no MESMO bloco do modo, por isso usa `conversa()` e `chatComSobre()`. Só lê.
 */
export const GLUE_CONSULTA_JS = String.raw`
  var csAssin = '', csUmChave = '', csRO = null, csLarg = null, csRaf = 0;
  function csNo(tag, cls, txt){ var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function csTirar(){
    var l = document.querySelectorAll('#dd-cs'); for (var i = 0; i < l.length; i++) if (l[i].parentNode) l[i].parentNode.removeChild(l[i]);
    csAssin = ''; csUmChave = ''; csLarg = null; if (csRO) { try { csRO.disconnect(); } catch (e) {} csRO = null; }
    if (csRaf && typeof cancelAnimationFrame === 'function') { try { cancelAnimationFrame(csRaf); } catch (e) {} } csRaf = 0;
  }
  // LINHA ÚNICA: quanto o lado direito (Sofia + Pausar) ocupa, contado da borda direita da linha da Sofia até o começo do primeiro botão visível
  function csDir(pz){
    var el = pz.querySelectorAll('button.sofia, .dd-bts'), esq = Infinity, i, r;
    for (i = 0; i < el.length; i++) { if (!el[i].getClientRects().length) continue; r = el[i].getBoundingClientRect(); if (r.width && r.left < esq) esq = r.left; }
    return esq === Infinity ? 0 : Math.ceil(pz.getBoundingClientRect().right - esq);
  }
  function csUmDesligar(b){ if (b.hasAttribute('data-um')) b.removeAttribute('data-um'); if (b.style && b.style.getPropertyValue('--dd-um-dir')) b.style.setProperty('--dd-um-dir', ''); }
  // Decide a linha única: '1' (cabe), 'mini' (cabe sem o rótulo «Sofia respondendo») ou nada (duas linhas, como era). Só mede quando algo que muda o tamanho mudou (largura da faixa, painel estreito, texto da Sofia):
  // nunca em laço, e o que ele grava (data-um na faixa) não reinicia a conta porque a chave é a mesma na passada seguinte. Sem o botão «Confirmar» na faixa, ou com o detalhe da Sofia aberto, pergunta/resultado/erro: desliga.
  function csAjustar(b){
    var pz = document.querySelector('.conversation-details-wrap>[data-dd-pausar]');
    var ok = !!(b && b.querySelector('.dd-cs-conf') && pz && pz.previousElementSibling === b && pz.hasAttribute('data-dd-passo-on') && !pz.hasAttribute('data-dd-aberto') && pz.querySelector('[data-dd-passo="confirmar"]') && !document.documentElement.hasAttribute('data-wap-escuro')
      && !document.documentElement.hasAttribute('data-dd-wa-amplo') && !pz.hasAttribute('data-wap-escondida'));
    // «Ampliar» ou linha da Sofia escondida: ela não tem tamanho, a medida daria 0 e a reserva ficaria em 0 px ao voltar (o «Confirmar» cairia sob o botão da Sofia). Desliga e zera a chave: ao voltar, mede de novo
    if (!ok) { if (b) csUmDesligar(b); csUmChave = ''; return; }
    var larg = csRO && csLarg != null ? csLarg : b.getBoundingClientRect().width, sof = pz.querySelector('button.sofia'), bt = pz.querySelector('.dd-bts');
    var chave = [larg, document.documentElement.getAttribute('data-dd-painel') || '', pz.getAttribute('data-dd-pausar'), sof ? sof.getAttribute('aria-label') : '', bt ? bt.textContent : ''].join('|');
    if (chave === csUmChave) return;
    csUmChave = chave;
    var tx = b.firstElementChild, esq = 46 + Math.min(tx ? tx.scrollWidth : 0, 170), i, f;
    for (i = 0; i < b.children.length; i++) { f = b.children[i]; if (f !== tx) esq += f.getBoundingClientRect().width + 10; }
    b.setAttribute('data-um', 'mini'); var mini = csDir(pz);
    b.setAttribute('data-um', '1'); var cheio = csDir(pz);
    if (cheio <= 0) { csUmDesligar(b); return; } // a linha da Sofia sem tamanho (por um motivo que não está acima): nunca reservar 0 px; a chave fica, então não mede a cada passada
    var m = LCS.modoLinha(larg, esq, cheio, mini);
    if (!m) { csUmDesligar(b); return; }
    if (b.getAttribute('data-um') !== m) b.setAttribute('data-um', m);
    b.style.setProperty('--dd-um-dir', (m === 'mini' ? mini : cheio) + 'px');
  }
  function csAtualizar(){
    var c = conversa(), d = c && c.id ? LCS.dados(chatComSobre(c).custom_attributes, Date.now(), LOGICA.horaNormal) : null;
    var wrap = document.querySelector('.conversation-details-wrap'), cab = wrap && wrap.firstElementChild;
    if (!d || !cab) { csTirar(); return; }
    var pcf = document.querySelector('[data-dd-passo="confirmar"]'); // o modo marca a faixa de passos com o tipo do passo; «confirmar» = consulta de amanhã a confirmar
    var ass = LCS.assinatura(c.id, d) + '|' + (pcf ? 'c' : ''), todas = document.querySelectorAll('#dd-cs'), banda = todas[0] || null, i;
    for (i = 1; i < todas.length; i++) if (todas[i].parentNode) todas[i].parentNode.removeChild(todas[i]); // sobra de reaplicação: nunca duas faixas
    if (banda && banda.previousElementSibling === cab && ass === csAssin) { csAjustar(banda); return; }
    if (banda && banda.parentNode) banda.parentNode.removeChild(banda);
    csAssin = ass; banda = csNo('div'); banda.id = 'dd-cs'; banda.setAttribute('data-q', LCS.classe(d)); banda.setAttribute('role', 'status');
    var tx = csNo('span'); tx.appendChild(csNo('b', '', 'Consulta ' + d.qd + (d.hr ? ' às ' + d.hr : ''))); if (d.cat) tx.appendChild(csNo('span', 'cat', ' · ' + d.cat));
    banda.appendChild(tx);
    if (LCS.SIT[d.sit]) { var s = csNo('span', 'sit', LCS.SIT[d.sit]); s.setAttribute('data-s', d.sit); banda.appendChild(s); }
    if (d.min != null && d.qd === 'hoje') { var rr = csNo('span', 'rel', LCS.relativo(d.min)); rr.setAttribute('data-curto', LCS.curto(d.min)); banda.appendChild(rr); }
    if (pcf) {
      var bc = csNo('button', 'dd-cs-conf', 'Confirmar'); bc.type = 'button'; bc.setAttribute('title', 'Põe o texto de confirmação na caixa de resposta. Nada é enviado.');
      bc.addEventListener('click', function(){ var o = document.querySelector('[data-dd-passo="confirmar"] button.acao'); if (o && !o.disabled) o.click(); }); // a MESMA ação do passo (agirPasso('confirmar')), sem copiar a regra
      banda.appendChild(bc);
    }
    if (cab.parentNode) cab.parentNode.insertBefore(banda, cab.nextSibling);
    csUmChave = ''; csLarg = null; if (csRO) { try { csRO.disconnect(); } catch (e) {} csRO = null; }
    if (csRaf && typeof cancelAnimationFrame === 'function') { try { cancelAnimationFrame(csRaf); } catch (e) {} } csRaf = 0; // o ajuste pendente era da faixa velha
    // a largura mudou (janela, painel do contato): conta de novo. A largura vem do observador (a passada não força o layout) e o ajuste espera o próximo quadro: mudar a altura da faixa dentro do próprio observador dá «ResizeObserver loop»
    if (typeof ResizeObserver === 'function') {
      try {
        csRO = new ResizeObserver(function(){
          csLarg = banda.getBoundingClientRect().width;
          if (typeof requestAnimationFrame !== 'function') { csAjustar(banda); return; }
          if (!csRaf) csRaf = requestAnimationFrame(function(){ csRaf = 0; if (banda.parentNode) csAjustar(banda); });
        });
        csRO.observe(banda);
      } catch (e) { csRO = null; }
    }
    csAjustar(banda);
  }
  function csLimpar(){ csTirar(); }
`;

/** O que entra no `menu.js` no lugar de `__PACOTE2__`: as funções puras (`LCS`) e a cola com o DOM. */
export const logicaConsultaJs = () => `var LCS = (function(){${LOGICA_CONSULTA_JS}})();${GLUE_CONSULTA_JS}`;
