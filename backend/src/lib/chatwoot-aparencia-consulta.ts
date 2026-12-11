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
 *
 * Só LÊ os campos da conversa aberta (`chatComSobre`): nada é gravado, nenhuma rede. Uma faixa só: sobra de reaplicação é removida. Texto de dado só por `textContent`.
 */
const P = 'html[data-dd-wap][data-dd-wa]';
const CAL = "<rect x='3' y='4' width='18' height='18' rx='2'/><path d='M16 2v4M8 2v4M3 10h18'/><path d='m9 16 2 2 4-4'/>";
const ico = (cor: string) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='18' height='18' viewBox='0 0 24 24' fill='none' stroke='${cor}' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'>${CAL}</svg>`)}")`;

export const CSS_CONSULTA = `
${P} #dd-cs{flex:0 0 auto;display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;box-sizing:border-box;min-height:42px;padding:6px 16px 6px 46px;border-bottom:1px solid #e9edef;background:#fff ${ico('#54656f')} 18px center/18px no-repeat;color:#3b4a54;font-family:var(--dd-wa-fonte);font-size:13.5px;line-height:18px}
${P} #dd-cs[data-q="hoje"]{background-image:${ico('#00a884')};box-shadow:inset 3px 0 0 #00a884}
${P} #dd-cs[data-q="passou"]{background-image:${ico('#b7791f')};box-shadow:inset 3px 0 0 #e9a23b}
${P}:has(#dd-cs) .conversation--header--actions [data-dd-wa-consulta]{display:none!important}
${P} #dd-cs b{font-weight:600;color:#111b21}
${P} #dd-cs .cat{color:#667781}
${P} #dd-cs .sit{display:inline-flex;align-items:center;height:20px;padding:0 8px;border-radius:10px;background:#e7f8f2;color:#00664f;font-size:12px;font-weight:600}
${P} #dd-cs .sit[data-s="Agendado"]{background:#f0f2f5;color:#54656f}
${P} #dd-cs .rel{margin-left:auto;color:#667781;font-size:12.5px;white-space:nowrap;font-variant-numeric:tabular-nums}
${P} #dd-cs[data-q="hoje"] .rel{color:#006b57;font-weight:600}
${P} #dd-cs[data-q="passou"] .rel{color:#8a5200;font-weight:600}
${P} #dd-cs .dd-cs-conf{flex:none;margin-inline-start:auto;height:26px;padding:0 12px;border:1px solid var(--dd-wa-verde-texto,#00664f);border-radius:9999px;background:transparent;color:var(--dd-wa-verde-texto,#00664f);font:600 12.5px/1 var(--dd-wa-fonte);cursor:pointer;white-space:nowrap;box-shadow:none}
${P} #dd-cs .dd-cs-conf:hover:not(:disabled){background:var(--dd-wa-verde-claro,#e7f8f2)}
${P} #dd-cs .dd-cs-conf:focus-visible{outline:2px solid var(--dd-wa-foco,#00a884);outline-offset:2px}
${P}:has(#dd-cs .dd-cs-conf) [data-dd-passo="confirmar"] .lado{display:none}
${P}:has(#dd-cs .dd-cs-conf) [data-dd-passo="confirmar"]{flex:1 1 auto;min-width:auto}
${P}[data-dd-painel="estreito"] #dd-cs .cat{display:none}
${P}[data-dd-painel="estreito"] #dd-cs .rel{font-size:0}
${P}[data-dd-painel="estreito"] #dd-cs .rel::after{content:attr(data-curto);font-size:12.5px}
`.trim();

/**
 * Funções puras da faixa (testadas com `new Function`; no navegador entram no MESMO bloco do modo, como `LCS`). Nada aqui toca o DOM.
 *  - dados(attrs, agora, norm): { qd: 'hoje'|'amanhã', hr, min, cat, sit } ou null quando não há faixa; `norm` é a LOGICA.horaNormal do CRM enxuto (hora em qualquer formato → HH:MM);
 *  - relativo(min): «em 2 h 10 min» / «passou há 15 min»; curto(min): «2h10» / «há 15 min»;
 *  - classe(d): 'hoje' | 'passou' | 'amanha'; assinatura(id, d): muda quando é preciso refazer a faixa.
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
  return { dados: dados, relativo: relativo, curto: curto, classe: classe, assinatura: assinatura, SIT: SIT };
`;

/**
 * A cola com o DOM. Entra no MESMO bloco do modo, por isso usa `conversa()` e `chatComSobre()`. Só lê.
 */
export const GLUE_CONSULTA_JS = String.raw`
  var csAssin = '';
  function csNo(tag, cls, txt){ var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function csTirar(){ var l = document.querySelectorAll('#dd-cs'); for (var i = 0; i < l.length; i++) if (l[i].parentNode) l[i].parentNode.removeChild(l[i]); csAssin = ''; }
  function csAtualizar(){
    var c = conversa(), d = c && c.id ? LCS.dados(chatComSobre(c).custom_attributes, Date.now(), LOGICA.horaNormal) : null;
    var wrap = document.querySelector('.conversation-details-wrap'), cab = wrap && wrap.firstElementChild;
    if (!d || !cab) { csTirar(); return; }
    var pcf = document.querySelector('[data-dd-passo="confirmar"]'); // o modo marca a faixa de passos com o tipo do passo; «confirmar» = consulta de amanhã a confirmar
    var ass = LCS.assinatura(c.id, d) + '|' + (pcf ? 'c' : ''), todas = document.querySelectorAll('#dd-cs'), banda = todas[0] || null, i;
    for (i = 1; i < todas.length; i++) if (todas[i].parentNode) todas[i].parentNode.removeChild(todas[i]); // sobra de reaplicação: nunca duas faixas
    if (banda && banda.previousElementSibling === cab && ass === csAssin) return;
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
  }
  function csLimpar(){ csTirar(); }
`;

/** O que entra no `menu.js` no lugar de `__PACOTE2__`: as funções puras (`LCS`) e a cola com o DOM. */
export const logicaConsultaJs = () => `var LCS = (function(){${LOGICA_CONSULTA_JS}})();${GLUE_CONSULTA_JS}`;
