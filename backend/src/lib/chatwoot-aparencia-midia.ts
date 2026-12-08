/**
 * Aparência «WhatsApp Web» — MÍDIA (prévias aprovadas pelo João em 08/12/2026: previa-galeria5.js, versão 1). Só aparece com a escolha
 * «WhatsApp Web» do menu do perfil; em «Atual» nada muda:
 *  - cartão «Mídia, links e docs» na tela do contato (até 4 miniaturas e o total);
 *  - visor em tela cheia (foto, vídeo, áudio e documento; setas e Esc);
 *  - GALERIA (versão 1): gaveta de 440 px à direita, tela cheia no celular; abas Mídia · Áudios · Docs · Links; grade de 3 por mês;
 *    áudio tocável com remetente e a transcrição dele (o MESMO casamento da bolha, do lote 3).
 *
 * Dados: um GET de leitura em /conversations/<id>/attachments (o axios do próprio Chatwoot). A resposta já vem do mais novo para o mais
 * antigo, 100 por página, com `meta.total_count`: a lista NÃO é invertida e o número do cartão vem do total (não do tamanho da página).
 * Só links http(s) viram imagem, vídeo, áudio, download ou link (nada de javascript: nem data:).
 * Cuidados: CSS sem barra invertida e só imagens `data:` embutidas; tudo escopado em `html[data-dd-wap][data-dd-wa]`.
 * As funções puras ficam aqui (testadas com `new Function`); a cola com o DOM é GLUE_MIDIA_JS (entra no mesmo bloco do modo, depois do lote 3).
 */
const P = 'html[data-dd-wap][data-dd-wa]';
const F = '"Segoe UI","Helvetica Neue",Helvetica,Arial,sans-serif';
const svg = (d: string, cor = '#54656f', w = 2) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='${cor}' stroke-width='${w}' stroke-linecap='round' stroke-linejoin='round'>${d}</svg>`)}")`;
const VOLTA = (cor: string) => svg("<path d='M19 12H5'/><path d='m12 19-7-7 7-7'/>", cor);
const PLAY = svg("<path d='M7 4.5v15l12-7.5z' fill='#54656f' stroke='none'/>", '#54656f');
const PAUSA = svg("<path d='M8 5v14M16 5v14'/>", '#54656f', 3);
const DOC = svg("<path d='M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z'/><path d='M14 3v5h5'/>", '#54656f', 1.6);
const LINK = svg("<path d='M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7'/><path d='M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7'/>", '#54656f', 1.8);
const PLAY_BRANCO = svg("<path d='M8 5v14l11-7z' fill='white' stroke='none'/>", '#fff');

export const CSS_MIDIA = `
/* cartão «Mídia, links e docs» na tela do contato */
${P} [data-wap-midia]{background:#fff;margin:0 8px 12px;border:1px solid #e9edef;border-radius:12px;padding:10px 16px 14px;cursor:default}
${P} [data-wap-midia] .t{display:flex;justify-content:space-between;align-items:center;font:500 13.5px/1.2 ${F};color:#667781;margin-bottom:10px}
${P} [data-wap-midia] .t b{font-weight:400;cursor:pointer;color:#667781;min-height:24px;display:inline-flex;align-items:center}
${P} [data-wap-midia] .g{display:flex;gap:6px}
${P} [data-wap-midia] .g a{width:72px;height:72px;border-radius:8px;background:#f0f2f5 center/cover no-repeat;display:grid;place-items:center;font:400 12px/1.2 ${F};color:#54656f;text-decoration:none;cursor:pointer;flex:none;text-align:center}
${P} [data-wap-midia] .g a[data-tipo=video]{background:#233138 ${PLAY_BRANCO} center/30px no-repeat}
${P} [data-wap-midia] .g a[data-tipo=doc],${P} [data-wap-midia] .g a[data-tipo=audio]{flex-direction:column;gap:4px;font:500 11px/1 ${F};color:#54656f;text-transform:uppercase}
@media (max-width:767px){ ${P} [data-wap-midia]{margin:8px 0 0;border:0;border-radius:0;padding:14px 24px 16px} ${P} [data-wap-midia] .t{font-size:14.5px} ${P} [data-wap-midia] .g a{width:80px;height:80px} }
/* galeria (versão 1): gaveta à direita de 440 px; no celular, tela cheia */
${P} [data-wap-galeria]{position:fixed;z-index:9998;background:#fff;display:flex;flex-direction:column;font-family:${F};color:#111b21;inset:0;left:auto;width:min(440px,100vw);box-shadow:-2px 0 12px rgba(11,20,26,.12)}
${P} [data-wap-galeria] .top{height:60px;flex:none;display:flex;align-items:center;gap:10px;padding:0 10px;border-bottom:1px solid #e9edef}
${P} [data-wap-galeria] .top .vt{width:44px;height:44px;border:0;border-radius:50%;background:transparent ${VOLTA('#3b4a54')} center/22px no-repeat;cursor:pointer;flex:none}
${P} [data-wap-galeria] .top h3{flex:1;margin:0;font:500 18px ${F};white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
${P} [data-wap-galeria] .miolo{display:flex;flex-direction:column;flex:1;min-height:0}
${P} [data-wap-galeria] .corpo{flex:1;overflow:auto}
${P} [data-wap-galeria] .abas{display:flex;border-bottom:1px solid #e9edef;flex:none}
${P} [data-wap-galeria] .abas button{flex:1;min-height:46px;border:0;background:none;font:500 14.5px ${F};color:#667781;cursor:pointer;border-bottom:3px solid transparent}
${P} [data-wap-galeria] .abas button[data-on]{color:#008069;border-bottom-color:#008069}
${P} [data-wap-galeria] .mes{padding:14px 16px 8px;font:500 13px ${F};color:#667781}
${P} [data-wap-galeria] .parcial{padding:10px 16px;font:400 13px/1.35 ${F};color:#667781;background:#f0f2f5}
${P} [data-wap-galeria] .gr{display:grid;grid-template-columns:repeat(3,1fr);gap:3px;padding:0 3px}
${P} [data-wap-galeria] .q{aspect-ratio:1;background:#f0f2f5 center/cover no-repeat;cursor:pointer;position:relative;border:0;padding:0;display:block;width:100%}
${P} [data-wap-galeria] .q[data-t=video]::after{content:"";position:absolute;left:6px;bottom:6px;width:18px;height:18px;background:${PLAY_BRANCO} center/16px no-repeat;filter:drop-shadow(0 0 2px rgba(0,0,0,.5))}
${P} [data-wap-galeria] .vazio{padding:48px 24px;text-align:center;color:#667781;font:400 14.5px/1.4 ${F}}
${P} [data-wap-galeria] .li{display:flex;align-items:center;gap:14px;padding:10px 16px;cursor:pointer;border:0;background:none;width:100%;box-sizing:border-box;text-align:left;font-family:${F};text-decoration:none}
${P} [data-wap-galeria] .li:hover{background:#f5f6f6}
${P} [data-wap-galeria] .li .ic{width:44px;height:44px;flex:none;border-radius:8px;background:#f0f2f5 center/24px no-repeat}
${P} [data-wap-galeria] .li .ic[data-t=doc]{background-image:${DOC}}
${P} [data-wap-galeria] .li .ic[data-t=link]{background-image:${LINK}}
${P} [data-wap-galeria] .li .tx{flex:1;min-width:0}
${P} [data-wap-galeria] .li b{display:block;font:400 15.5px/1.3 ${F};color:#111b21;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
${P} [data-wap-galeria] .li small{display:block;font:400 13px/1.35 ${F};color:#667781;margin-top:2px}
${P} [data-wap-galeria] .li i{font-style:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font:400 13.5px/1.35 ${F};color:#3b4a54;margin-top:3px}
${P} [data-wap-galeria] .tc{width:44px;height:44px;flex:none;border-radius:50%;border:0;background:#e7f8f3 ${PLAY} 55% center/20px no-repeat;cursor:pointer}
${P} [data-wap-galeria] .tc[data-tocando]{background-color:#d9fdd3;background-image:${PAUSA};background-position:center}
/* visor em tela cheia */
${P} [data-wap-visor]{position:fixed;inset:0;z-index:9999;background:#0b141a;display:flex;flex-direction:column}
${P} [data-wap-visor] .top{height:56px;flex:none;display:flex;align-items:center;gap:12px;padding:0 10px;color:#e9edef;font:400 15px ${F}}
${P} [data-wap-visor] .top .n{flex:1}
${P} [data-wap-visor] .top button,${P} [data-wap-visor] .top a{width:44px;height:44px;border:0;border-radius:50%;background:transparent center/22px no-repeat;cursor:pointer;display:block}
${P} [data-wap-visor] .top button{background-image:${VOLTA('#e9edef')}}
${P} [data-wap-visor] .top a{background-image:${svg("<path d='M12 4v11'/><path d='m7 10 5 5 5-5'/><path d='M5 20h14'/>", '#e9edef')}}
${P} [data-wap-visor] .top a:not([href]){display:none}
${P} [data-wap-visor] .c{flex:1;min-height:0;display:grid;place-items:center;padding:8px}
${P} [data-wap-visor] .c :is(img,video){max-width:100%;max-height:100%;object-fit:contain}
${P} [data-wap-visor] .c audio{width:min(420px,90vw)}
${P} [data-wap-visor] .c .doc,${P} [data-wap-visor] .c .nao{color:#e9edef;font:500 16px ${F};text-decoration:none;background:#233138;padding:16px 22px;border-radius:12px}
${P} [data-wap-visor] > button{position:absolute;top:50%;width:48px;height:48px;margin-top:-24px;border:0;border-radius:50%;background:rgba(255,255,255,.12) center/22px no-repeat;cursor:pointer}
${P} [data-wap-visor] > button[data-a=ant]{left:12px;background-image:${svg("<path d='m15 18-6-6 6-6'/>", '#fff')}}
${P} [data-wap-visor] > button[data-a=prox]{right:12px;background-image:${svg("<path d='m9 18 6-6-6-6'/>", '#fff')}}
${P} [data-wap-visor][data-um] > button{display:none}
`.trim();

/**
 * Funções puras da mídia (testadas com `new Function`; no navegador entram no MESMO bloco do modo, como `LM`).
 * Nada aqui toca o DOM. Textos e datas em português sem depender de Intl (o resultado é o mesmo em qualquer navegador).
 */
export const LOGICA_MIDIA_JS = String.raw`
  var MESES = ['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
  var DIAS = ['dom','seg','ter','qua','qui','sex','sáb'];
  // só http(s) vira imagem, vídeo, áudio, download ou link: javascript:, data:, blob: e o resto não passam
  function urlHttp(u){ var s = String(u == null ? '' : u).replace(/^\s+|\s+$/g, ''); return /^https?:\/\/[^\s"<>]+$/i.test(s) ? s : ''; }
  function ehVisual(a){ return !!a && (a.file_type === 'image' || a.file_type === 'video'); }
  function ehAudio(a){ return !!a && a.file_type === 'audio'; }
  // só o que o Chatwoot marca como arquivo é documento: localização, contato e «fallback» não viram «Documento DOC»
  function ehDocumento(a){ return !!a && a.file_type === 'file'; }
  // a extensão vem do campo extension ou do fim do caminho do arquivo (só se parecer extensão); sem ela, vazio: ninguém inventa «DOC» nem pedaço de endereço
  function extDe(a){
    var e = String((a && a.extension) || '').replace(/^\./, '');
    if (!e) { var seg = String((a && a.data_url) || '').split(/[?#]/)[0].split('/').pop() || '', m = seg.match(/\.([A-Za-z0-9]{1,5})$/); e = m ? m[1] : ''; }
    return /^[A-Za-z0-9]{1,5}$/.test(e) ? e.toUpperCase() : '';
  }
  // quais anexos aparecem no cartão do contato (índices da lista): fotos/vídeos e docs; só áudio na conversa = os áudios
  function indicesDoCartao(lista){
    var vis = [], docs = [], aud = [], i;
    for (i = 0; i < lista.length; i++) { if (ehVisual(lista[i])) vis.push(i); else if (ehAudio(lista[i])) aud.push(i); else if (ehDocumento(lista[i])) docs.push(i); }
    var q = vis.concat(docs); if (!q.length) q = aud;
    return q.slice(0, 4);
  }
  // a resposta do Chatwoot: { payload: [...mais novo primeiro], meta: { total_count } } (ou só a lista). Devolve { lista, total } com total >= lista.length
  function lerAnexos(corpo){
    var l = Array.isArray(corpo) ? corpo : (corpo && Array.isArray(corpo.payload) ? corpo.payload : []);
    var t = corpo && corpo.meta ? Number(corpo.meta.total_count) : NaN;
    return { lista: l, total: isFinite(t) && t >= l.length ? t : l.length };
  }
  function avisoParcial(n, total){ return total > n ? 'Mostrando as ' + n + ' mais recentes de ' + total + '.' : ''; }
  function mesmoDia(a, b){ return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
  function mesRotulo(tsSeg, agoraMs){
    var d = new Date(Number(tsSeg || 0) * 1000), h = new Date(agoraMs);
    if (d.getMonth() === h.getMonth() && d.getFullYear() === h.getFullYear()) return 'Este mês';
    var m = MESES[d.getMonth()]; m = m.charAt(0).toUpperCase() + m.slice(1);
    return d.getFullYear() === h.getFullYear() ? m : m + ' de ' + d.getFullYear();
  }
  function diaRotulo(tsSeg, agoraMs){
    var d = new Date(Number(tsSeg || 0) * 1000), h = new Date(agoraMs), o = new Date(agoraMs); o.setDate(h.getDate() - 1);
    if (mesmoDia(d, h)) return 'Hoje';
    if (mesmoDia(d, o)) return 'Ontem';
    var dd = String(d.getDate()); if (dd.length < 2) dd = '0' + dd; var mm = String(d.getMonth() + 1); if (mm.length < 2) mm = '0' + mm;
    return DIAS[d.getDay()] + ' ' + dd + '/' + mm;
  }
  function horaDe(tsSeg){ var d = new Date(Number(tsSeg || 0) * 1000), h = String(d.getHours()), m = String(d.getMinutes()); return (h.length < 2 ? '0' + h : h) + ':' + (m.length < 2 ? '0' + m : m); }
  // 1 MB aparece como «1 MB», nunca «1024 kB»: o corte é pelo número de kB já arredondado
  function kbTexto(n){ n = Number(n) || 0; if (!n) return ''; var kb = Math.max(1, Math.round(n / 1024)); if (kb >= 1024) return (n / 1048576).toFixed(1).replace('.', ',').replace(/,0$/, '') + ' MB'; return kb + ' kB'; }
  function quemDe(a){ var s = (a && a.sender) || {}; if (s.type === 'contact' || s.contact_type) return 'Paciente'; return String(s.name || 'Clínica').split(' ')[0]; }
  // grupos de itens vizinhos com o mesmo rótulo (por mês): [{ k: 'Este mês', ids: [0, 1, 2] }]
  function agrupar(lista, rotulo){
    var g = [];
    for (var i = 0; i < lista.length; i++) { var k = rotulo(lista[i]), u = g[g.length - 1]; if (u && u.k === k) u.ids.push(i); else g.push({ k: k, ids: [i] }); }
    return g;
  }
  // links das mensagens PÚBLICAS, do mais novo ao mais antigo (as mensagens vêm em ordem; nota privada não entra)
  function linksDe(msgs){
    var out = [];
    for (var i = 0; i < msgs.length; i++) {
      var m = msgs[i]; if (!m || m.private || m.message_type === 2) continue; // nota privada e atividade («Fulano resolveu a conversa») não têm link do paciente
      var us = String(m.content || '').match(/https?:\/\/[^\s<>()"']+/g) || [];
      for (var j = 0; j < us.length; j++) { var u = urlHttp(us[j].replace(/[.,;!?]+$/, '')); if (u) out.push({ url: u, created_at: m.created_at, quem: m.message_type === 0 ? 'Paciente' : 'Clínica' }); }
    }
    return out.reverse();
  }
  function volta(i, n){ return n > 0 ? ((i % n) + n) % n : -1; }
  // o que o visor recebe: se o item clicado é foto ou vídeo, só as fotos e vídeos (com o índice convertido para essa sublista); qualquer outro item abre sozinho, sem setas
  function sublistaVisor(lista, i){
    var a = lista[i]; if (!a) return { lista: [], i: 0 };
    if (!ehVisual(a)) return { lista: [a], i: 0 };
    var v = [], k = 0;
    for (var j = 0; j < lista.length; j++) { if (ehVisual(lista[j])) { if (j === i) k = v.length; v.push(lista[j]); } }
    return { lista: v, i: k };
  }
  // com 1 item as setas não fazem nada: devolve o mesmo índice
  function passoVisor(i, n, d){ return n < 2 ? i : volta(i + d, n); }
  function rotuloVisor(i, n){ return n > 1 ? (i + 1) + ' de ' + n : ''; }
  return { urlHttp: urlHttp, ehVisual: ehVisual, ehAudio: ehAudio, ehDocumento: ehDocumento, extDe: extDe, indicesDoCartao: indicesDoCartao, lerAnexos: lerAnexos, avisoParcial: avisoParcial, mesRotulo: mesRotulo, diaRotulo: diaRotulo, horaDe: horaDe, kbTexto: kbTexto, quemDe: quemDe, agrupar: agrupar, linksDe: linksDe, volta: volta, rotuloVisor: rotuloVisor, sublistaVisor: sublistaVisor, passoVisor: passoVisor };
`;

/**
 * A cola com o DOM. Entra no MESMO bloco do modo (`__MIDIA__`), por isso usa `loja()`, `visualWap()`, e o `transcricaoDoAudio` do lote 3.
 * Regras que cumpre (e o teste confere): só roda com html[data-dd-wap]; sem ele desfaz o que criou; nenhuma escrita no Chatwoot (só leitura da loja e UM GET de
 * anexos, só com a aba visível e a tela do contato aberta); nenhum observador e nenhum timer (roda no laço de 1 s); nenhum ouvinte novo no documento; nada de innerHTML.
 */
export const GLUE_MIDIA_JS = String.raw`
  // ── MÍDIA da aparência «WhatsApp Web»: cartão na tela do contato, visor em tela cheia e galeria ──
  var mdAtivo = false, md = { anexos: {}, totais: {}, em: {}, pedindo: {}, somAtual: null, foco: null, conv: null };
  function mdNo(tag, cls, texto){ var e = document.createElement(tag); if (cls) e.className = cls; if (texto != null) e.textContent = texto; return e; }
  function mdFlag(e, a, on){ if (e.hasAttribute(a) !== !!on) { if (on) e.setAttribute(a, ''); else e.removeAttribute(a); } }
  function mdTira(e){ if (e && e.parentNode) e.parentNode.removeChild(e); }
  function mdTodos(sel, f){ var ns = document.querySelectorAll(sel); for (var i = 0; i < ns.length; i++) f(ns[i]); }
  function mdConta(){ var m = String(location.pathname).match(/\/accounts\/(\d+)/); return m ? m[1] : null; }
  function mdConvId(){ var m = String(location.pathname).match(/\/conversations\/(\d+)/); return m ? Number(m[1]) : null; }
  function mdMsgs(){ var s = loja(), c = s && s.getters && s.getters.getSelectedChat; return (c && c.messages) || []; }
  function mdBotao(e){ e.setAttribute('role', 'button'); e.setAttribute('tabindex', '0'); e.addEventListener('keydown', function(ev){ if (ev && (ev.key === 'Enter' || ev.key === ' ')) { if (ev.preventDefault) ev.preventDefault(); e.click(); } }); return e; }
  function mdUrl(u){ return 'url("' + String(u || '').replace(/"/g, '%22').replace(/\\/g, '%5C').replace(/[\r\n]/g, '') + '")'; }
  // as miniaturas só aceitam http(s); outra coisa fica sem imagem
  function mdFundo(e, a){ var u = LM.urlHttp(a.thumb_url) || LM.urlHttp(a.data_url); if (u) e.style.backgroundImage = mdUrl(u); }

  // GET de leitura dos anexos da conversa: só com a aba visível (o laço de 1 s nunca pede com a aba escondida)
  function mdAnexos(id){
    var p = md.pedindo[id]; if ((p && Date.now() - p.t < 20000) || document.hidden) return; // pedido pendurado há mais de 20 s não segura o cartão: um novo pedido vale no lugar dele
    var ax = window.axios, conta = mdConta(); if (!ax || !ax.get || !conta) { md.anexos[id] = []; md.totais[id] = 0; md.em[id] = Date.now(); return; }
    var tk = { t: Date.now() }; md.pedindo[id] = tk;
    ax.get('/api/v1/accounts/' + conta + '/conversations/' + id + '/attachments', { timeout: 15000 }).then(function(r){
      if (md.pedindo[id] !== tk) return; // resposta de um pedido que já foi trocado
      var d = LM.lerAnexos(r && r.data); // já vem do mais novo para o mais antigo: não se inverte
      md.anexos[id] = d.lista; md.totais[id] = d.total; md.em[id] = Date.now(); md.pedindo[id] = null;
    }).catch(function(){ if (md.pedindo[id] !== tk) return; if (!md.anexos[id]) { md.anexos[id] = []; md.totais[id] = 0; } md.em[id] = Date.now(); md.pedindo[id] = null; });
  }
  function mdTile(a, i){
    var t = a.file_type === 'image' ? 'image' : a.file_type === 'video' ? 'video' : a.file_type === 'audio' ? 'audio' : 'doc', e = mdNo('a');
    e.setAttribute('data-i', String(i)); e.setAttribute('data-tipo', t); mdBotao(e);
    if (t === 'image') mdFundo(e, a);
    else if (t === 'audio') { e.appendChild(document.createTextNode('♪')); e.appendChild(mdNo('span', '', 'áudio')); }
    else if (t === 'doc') { e.appendChild(document.createTextNode('📄')); e.appendChild(mdNo('span', '', LM.extDe(a) || 'arquivo')); }
    return e;
  }
  function mdMidia(){
    var id = mdConvId(), pn = document.querySelector('section > div.max-w-sm.fixed'), cab = pn && pn.querySelector('[channel-type]'), el = pn && pn.querySelector('[data-wap-midia]');
    if (el && el.getAttribute('data-conv') !== String(id)) { mdTira(el); el = null; }
    if (!cab || !id) return; // tela do contato fechada: nada é pedido
    var dado = md.anexos[id];
    if (dado === undefined) { mdAnexos(id); return; }
    if (Date.now() - (md.em[id] || 0) > 60000) mdAnexos(id); // atualiza de tempos em tempos (só com a aba visível, dentro do mdAnexos)
    var chave = dado.length + ':' + md.totais[id] + ':' + (dado.length ? String(dado[0].id) + ':' + String(dado[dado.length - 1].id) : ''); // muda quando a lista muda, mesmo com o mesmo tamanho
    if (el && el.getAttribute('data-n') !== chave) { mdTira(el); el = null; }
    if (el || !dado.length) return;
    var q = LM.indicesDoCartao(dado); if (!q.length) return;
    el = mdNo('div'); el.setAttribute('data-wap-midia', ''); el.setAttribute('data-conv', String(id)); el.setAttribute('data-n', chave);
    var t = mdNo('div', 't', 'Mídia, links e docs'), b = mdNo('b', '', md.totais[id] + ' ›'); b.setAttribute('data-a', 'tudo'); mdBotao(b); t.appendChild(b); el.appendChild(t);
    var g = mdNo('div', 'g'); for (var k = 0; k < q.length; k++) g.appendChild(mdTile(dado[q[k]], q[k])); el.appendChild(g);
    el.addEventListener('click', function(ev){
      var al = ev.target && ev.target.closest ? ev.target.closest('a[data-i]') : null;
      var atual = md.anexos[id] || dado; // sempre a lista de agora, não a da hora em que o cartão foi criado
      if (al) { ev.preventDefault(); ev.stopPropagation(); mdAbreVisor(atual, Number(al.getAttribute('data-i'))); return; }
      if (ev.target && ev.target.closest && ev.target.closest('[data-a=tudo]')) { ev.preventDefault(); ev.stopPropagation(); mdGaleria(atual, md.totais[id]); }
    });
    var ct = pn.querySelector('[data-wap-ct]'); if (ct && ct.parentNode) ct.parentNode.insertBefore(el, ct); else if (cab.parentNode) cab.parentNode.insertBefore(el, cab.nextSibling);
  }
  // o visor e a galeria ficam DENTRO da tela do contato: no celular um toque fora dela fecha a tela (o Chatwoot trata como «clique fora») e a galeria levaria o contato junto
  function mdRaiz(){ return document.querySelector('section > div.max-w-sm.fixed') || document.body; }
  function mdPausaMidia(raiz){ var ms = raiz.querySelectorAll('video,audio'); for (var i = 0; i < ms.length; i++) { try { ms[i].pause(); } catch (e) {} } }
  function mdFechaVisor(){
    var vs = document.querySelectorAll('[data-wap-visor]'); if (!vs.length) return;
    for (var i = 0; i < vs.length; i++) { mdPausaMidia(vs[i]); mdTira(vs[i]); }
    var f = md.foco; md.foco = null; if (f && f.focus && f.parentNode) { try { f.focus(); } catch (e) {} }
  }
  // o visor só passa fotos e vídeos (o índice clicado é convertido); outro tipo abre sozinho
  function mdAbreVisor(lista, i0){ var s = LM.sublistaVisor(lista, i0); if (s.lista.length) mdVisor(s.lista, s.i); }
  function mdVisor(lista, i0){
    mdFechaVisor(); mdParaSom();
    md.foco = document.activeElement || null;
    var v = mdNo('div'); v.setAttribute('data-wap-visor', ''); v.setAttribute('role', 'dialog'); v.setAttribute('aria-modal', 'true'); v.setAttribute('aria-label', 'Visualizador de mídia'); mdFlag(v, 'data-um', lista.length < 2);
    var top = mdNo('div', 'top'), x = mdNo('button'), n = mdNo('span', 'n'), dl = mdNo('a'), c = mdNo('div', 'c'), ant = mdNo('button'), prox = mdNo('button'), i = i0;
    x.type = 'button'; x.setAttribute('data-a', 'x'); x.setAttribute('aria-label', 'Voltar');
    dl.target = '_blank'; dl.rel = 'noopener'; dl.setAttribute('aria-label', 'Baixar'); dl.title = 'Baixar';
    ant.type = 'button'; ant.setAttribute('data-a', 'ant'); ant.setAttribute('aria-label', 'Anterior'); prox.type = 'button'; prox.setAttribute('data-a', 'prox'); prox.setAttribute('aria-label', 'Próxima');
    top.appendChild(x); top.appendChild(n); top.appendChild(dl); v.appendChild(top); v.appendChild(c); v.appendChild(ant); v.appendChild(prox);
    function mostra(k){
      i = LM.volta(k, lista.length); var a = lista[i], u = LM.urlHttp(a.data_url); mdPausaMidia(c); while (c.firstChild) c.removeChild(c.firstChild);
      var m;
      if (!u) m = mdNo('div', 'nao', 'Arquivo indisponível');
      else if (a.file_type === 'image') { m = mdNo('img'); m.src = u; m.alt = ''; }
      else if (a.file_type === 'video') { m = mdNo('video'); m.src = u; m.controls = true; m.playsInline = true; }  // nada toca sozinho: quem decide é quem está olhando
      else if (a.file_type === 'audio') { m = mdNo('audio'); m.src = u; m.controls = true; }
      else { m = mdNo('a', 'doc', '📄 Abrir documento' + (LM.extDe(a) ? ' (' + LM.extDe(a) + ')' : '')); m.href = u; m.target = '_blank'; m.rel = 'noopener'; }
      c.appendChild(m); n.textContent = LM.rotuloVisor(i, lista.length);
      if (u) dl.href = u; else dl.removeAttribute('href');
    }
    x.addEventListener('click', mdFechaVisor);
    ant.addEventListener('click', function(){ if (lista.length > 1) mostra(LM.passoVisor(i, lista.length, 1)); }); // a lista vem do mais novo para o mais antigo: «anterior» é o mais antigo
    prox.addEventListener('click', function(){ if (lista.length > 1) mostra(LM.passoVisor(i, lista.length, -1)); }); // com 1 item não faz nada (não recomeça o vídeo)
    mdRaiz().appendChild(v); mostra(i); x.focus();
  }
  // o som da galeria: pára ao trocar de aba, ao abrir o visor, ao fechar a galeria e quando a galeria some da tela por qualquer outro motivo
  function mdParaSom(){ var s = md.somAtual; if (s) { try { s.a.pause(); } catch (e) {} s.b.removeAttribute('data-tocando'); md.somAtual = null; } }
  function mdFechaGaleria(){ mdParaSom(); mdTodos('[data-wap-galeria]', mdTira); }
  function mdLiAudio(a, i){
    var d = mdNo('div', 'li'), tc = mdNo('button', 'tc'), tx = mdNo('div', 'tx'), t = transcricaoDoAudio(mdMsgs(), a.message_id), agora = Date.now();
    d.setAttribute('data-i', String(i)); tc.type = 'button'; tc.setAttribute('data-toca', String(i)); tc.setAttribute('aria-label', 'Tocar áudio');
    tx.appendChild(mdNo('b', '', 'Áudio de ' + LM.quemDe(a)));
    tx.appendChild(mdNo('small', '', LM.diaRotulo(a.created_at, agora) + ' · ' + LM.horaDe(a.created_at) + (a.file_size ? ' · ' + LM.kbTexto(a.file_size) : '')));
    if (t) tx.appendChild(mdNo('i', '', '"' + t + '"'));
    d.appendChild(tc); d.appendChild(tx); return d;
  }
  function mdGaleriaRender(miolo, lista, total, links, aba){
    mdParaSom(); while (miolo.firstChild) miolo.removeChild(miolo.firstChild);
    var agora = Date.now(), abas = mdNo('div', 'abas'), corpo = mdNo('div', 'corpo'), vis = [], aud = [], docs = [], i, parcial = LM.avisoParcial(lista.length, total);
    abas.setAttribute('role', 'tablist');
    [['m', 'Mídia'], ['a', 'Áudios'], ['d', 'Docs'], ['l', 'Links']].forEach(function(x){ var b = mdNo('button', '', x[1]); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('data-aba', x[0]); b.setAttribute('aria-selected', x[0] === aba ? 'true' : 'false'); mdFlag(b, 'data-on', x[0] === aba); abas.appendChild(b); });
    for (i = 0; i < lista.length; i++) { if (LM.ehVisual(lista[i])) vis.push(i); else if (LM.ehAudio(lista[i])) aud.push(i); else if (LM.ehDocumento(lista[i])) docs.push(i); }
    if (parcial && aba !== 'l') corpo.appendChild(mdNo('div', 'parcial', parcial));
    if (aba === 'l') corpo.appendChild(mdNo('div', 'parcial', 'Só aparecem os links das mensagens já carregadas nesta conversa; avisos do sistema ficam de fora.'));
    function vazio(t){ corpo.appendChild(mdNo('div', 'vazio', t)); }
    function porMes(ids, desenha){
      var g = LM.agrupar(ids.map(function(k){ return lista[k]; }), function(a){ return LM.mesRotulo(a.created_at, agora); });
      g.forEach(function(x){ corpo.appendChild(mdNo('div', 'mes', x.k)); desenha(x.ids.map(function(j){ return ids[j]; })); });
    }
    if (aba === 'm') {
      if (!vis.length) vazio('Nenhuma foto ou vídeo nesta conversa');
      else porMes(vis, function(ids){ var gr = mdNo('div', 'gr'); ids.forEach(function(k){ var a = lista[k], q = mdNo('button', 'q'); q.type = 'button'; q.setAttribute('data-i', String(k)); q.setAttribute('data-t', a.file_type); q.setAttribute('aria-label', a.file_type === 'video' ? 'Abrir vídeo' : 'Abrir foto'); if (a.file_type === 'image') mdFundo(q, a); else q.style.backgroundColor = '#233138'; gr.appendChild(q); }); corpo.appendChild(gr); });
    } else if (aba === 'a') {
      if (!aud.length) vazio('Nenhum áudio');
      else porMes(aud, function(ids){ ids.forEach(function(k){ corpo.appendChild(mdLiAudio(lista[k], k)); }); });
    } else if (aba === 'd') {
      if (!docs.length) vazio('Nenhum documento nesta conversa');
      docs.forEach(function(k){
        var a = lista[k], d = mdNo('div', 'li'), ic = mdNo('span', 'ic'), tx = mdNo('div', 'tx'); d.setAttribute('data-i', String(k)); ic.setAttribute('data-t', 'doc');
        tx.appendChild(mdNo('b', '', 'Documento' + (LM.extDe(a) ? ' ' + LM.extDe(a) : ''))); tx.appendChild(mdNo('small', '', LM.quemDe(a) + ' · ' + LM.diaRotulo(a.created_at, agora) + (a.file_size ? ' · ' + LM.kbTexto(a.file_size) : '')));
        d.appendChild(ic); d.appendChild(tx); corpo.appendChild(d);
      });
    } else {
      if (!links.length) vazio('Nenhum link nesta conversa');
      links.forEach(function(l){
        var u = LM.urlHttp(l.url); if (!u) return;
        var d = mdNo('a', 'li'), ic = mdNo('span', 'ic'), tx = mdNo('div', 'tx'); d.href = u; d.target = '_blank'; d.rel = 'noopener'; ic.setAttribute('data-t', 'link');
        tx.appendChild(mdNo('b', '', u.replace(/^https?:\/\//i, ''))); tx.appendChild(mdNo('small', '', l.quem + ' · ' + LM.diaRotulo(l.created_at, agora)));
        d.appendChild(ic); d.appendChild(tx); corpo.appendChild(d);
      });
    }
    miolo.appendChild(abas); miolo.appendChild(corpo);
  }
  function mdGaleria(lista, total){
    mdFechaGaleria();
    var g = mdNo('div'), top = mdNo('div', 'top'), vt = mdNo('button', 'vt'), miolo = mdNo('div', 'miolo'), links = LM.linksDe(mdMsgs());
    g.setAttribute('data-wap-galeria', ''); g.setAttribute('role', 'dialog'); g.setAttribute('aria-label', 'Mídia, links e docs');
    vt.type = 'button'; vt.setAttribute('aria-label', 'Voltar'); top.appendChild(vt); top.appendChild(mdNo('h3', '', 'Mídia, links e docs')); g.appendChild(top); g.appendChild(miolo);
    vt.addEventListener('click', mdFechaGaleria);
    g.addEventListener('click', function(ev){
      var t = ev.target; if (!t || !t.closest) return;
      var ab = t.closest('[data-aba]'); if (ab) { mdGaleriaRender(miolo, lista, total, links, ab.getAttribute('data-aba')); return; }
      var tc = t.closest('[data-toca]');
      if (tc) {
        ev.preventDefault(); var a = lista[Number(tc.getAttribute('data-toca'))], u = LM.urlHttp(a && a.data_url);
        if (md.somAtual && md.somAtual.b === tc) { mdParaSom(); return; }
        mdParaSom(); if (!u) return;
        var au = new Audio(u), p = au.play(); if (p && p.catch) p.catch(function(){});
        tc.setAttribute('data-tocando', ''); au.addEventListener('ended', mdParaSom); md.somAtual = { a: au, b: tc }; return;
      }
      var it = t.closest('[data-i]'); if (it && !t.closest('a.li')) { ev.preventDefault(); mdParaSom(); mdAbreVisor(lista, Number(it.getAttribute('data-i'))); }
    });
    mdGaleriaRender(miolo, lista, total, links, 'm'); mdRaiz().appendChild(g); vt.focus();
  }
  // teclado (chamada pelo ouvinte que o modo já tinha, ANTES do resto): o visor é uma janela por cima de tudo (Esc fecha, ← → passam as fotos);
  // a galeria só fecha com o Esc se o foco está nela ou solto na página: com o foco em outro campo o Esc segue para o Chatwoot. Devolve true quando tratou a tecla
  function mdEditavel(t){ return !!(t && (t.isContentEditable || (t.tagName && /^(INPUT|TEXTAREA|SELECT)$/i.test(t.tagName)))); }
  function midiaTeclado(e){
    if (!visualWap()) return false;
    var visor = document.querySelector('[data-wap-visor]'), galeria = document.querySelector('[data-wap-galeria]'), t = e.target;
    if (visor && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      if (mdEditavel(t)) return false;
      var b = visor.querySelector('button[data-a=' + (e.key === 'ArrowLeft' ? 'ant' : 'prox') + ']'); if (b && b.click) { e.preventDefault(); e.stopImmediatePropagation(); b.click(); return true; } return false;
    }
    if (e.key !== 'Escape') return false;
    if (visor) { e.preventDefault(); e.stopImmediatePropagation(); mdFechaVisor(); return true; }
    if (galeria) {
      var dentro = !!(t && t.closest && t.closest('[data-wap-galeria]')), solto = !t || t === document.body || t === document.documentElement || !t.closest;
      if (dentro || solto) { e.preventDefault(); e.stopImmediatePropagation(); mdFechaGaleria(); return true; }
    }
    return false;
  }

  // ── o laço (1 s): liga, mantém e desfaz ──
  function limparMidia(){
    mdFechaVisor(); mdFechaGaleria(); mdTodos('[data-wap-midia]', mdTira);
    md.foco = null; md.conv = null; md.somAtual = null;
  }
  function atualizarMidia(){
    if (!visualWap()) { if (mdAtivo) { mdAtivo = false; limparMidia(); } return; }
    mdAtivo = true;
    var id = mdConvId(); if (id !== md.conv) { md.conv = id; mdFechaGaleria(); mdFechaVisor(); }
    try { mdMidia(); } catch (e) {}
    if (md.somAtual && !document.querySelector('[data-wap-galeria]')) mdParaSom(); // a galeria saiu da tela: o som não fica tocando sem ela
  }
`;

/** O que entra no `menu.js` no lugar de `__MIDIA__`: as funções puras (`LM`) e a cola com o DOM. */
export const logicaMidiaJs = () => `var LM = (function(){${LOGICA_MIDIA_JS}})();\n${GLUE_MIDIA_JS}`;
