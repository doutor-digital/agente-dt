/**
 * Aparência «WhatsApp Web» — PRÉVIA AO PASSAR O MOUSE na lista, versão 4 «Só a última» (aprovada pelo João em 11/12/2026: provador.js, escolha pv=4).
 *
 * Parar o mouse 450 ms numa conversa da lista abre um balão escuro, ao lado da linha, só com a ÚLTIMA mensagem (quem escreveu, hora e até 4 linhas de texto).
 * Mensagem sem texto vira «Áudio», «Foto», «Vídeo» ou «Anexo». Nota privada aparece como «Nota · nome». Só em tela com mouse (hover); no celular nada acontece.
 *
 * Só LÊ: um GET das mensagens da conversa (`conversations/ID/messages`, pelo `cwApi` do modo), guardado por 60 s. Nada é gravado. O balão não recebe clique (pointer-events:none) e some ao rolar,
 * ao clicar ou ao sair da linha. Nunca há dois balões: o nó antigo é tirado antes de o novo nascer. A conversa é achada pelo NOME na lista da loja; nome repetido = sem prévia (falha fechado).
 *
 * Cuidados: texto de conversa só entra por `textContent`; CSS escopado em `html[data-dd-wap][data-dd-wa]`, sem barra invertida, imagens só `data:`; os ouvintes do documento só existem com a aparência ligada.
 */
const P = 'html[data-dd-wap][data-dd-wa]';

export const CSS_PREVIA = `
@keyframes ddPvEntra{from{opacity:0;transform:translateY(3px)}to{opacity:1;transform:none}}
${P} #dd-pv{position:fixed;z-index:9000;box-sizing:border-box;max-width:300px;padding:8px 11px 9px;border-radius:6px;background:#233138;color:#e9edef;box-shadow:0 2px 8px rgba(11,20,26,.3);font-family:var(--dd-wa-fonte);pointer-events:none;animation:ddPvEntra .12s ease-out}
${P} #dd-pv .h{display:flex;gap:6px;margin-bottom:3px;font-size:12px;line-height:16px;color:#aebac1}
${P} #dd-pv .h b{font-weight:600;color:#e9edef}
${P} #dd-pv .tx{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:4;overflow:hidden;white-space:pre-line;word-break:break-word;font-size:13px;line-height:18px;color:#e9edef}
${P} #dd-pv .tx.m{font-style:italic;color:#aebac1}
${P} #dd-pv .vz{font-size:13px;line-height:18px;color:#aebac1}
@media (prefers-reduced-motion: reduce){
${P} #dd-pv{animation:none}
}
`.trim();

/**
 * Funções puras da prévia (testadas com `new Function`; no navegador entram no MESMO bloco do modo, como `LPV`). Nada aqui toca o DOM.
 *  - hhmm(seg): «14:05»;
 *  - primeiro(nome): o primeiro nome;
 *  - ehSofia(msg): a mensagem de saída veio do robô (agent_bot ou nome «Sofia»);
 *  - textoDa(msg): { t, mudo }: o texto, ou o nome do anexo quando a mensagem não tem texto;
 *  - quemDa(msg, nomeDoContato): «Nota · Ana», «Sofia», «Ana» (equipe) ou o primeiro nome do paciente;
 *  - ultimaDa(lista): a última mensagem de verdade (entrada ou saída; ignora atividade do sistema), ou null;
 *  - nomeDe(conversa), porNome(todas): índice nome minúsculo → conversa (ou «dup» quando o nome se repete).
 */
export const LOGICA_PREVIA_JS = String.raw`
  function pad2(n){ return (n < 10 ? '0' : '') + n; }
  function hhmm(s){ var d = new Date(s * 1000); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
  function primeiro(s){ return String(s || '').trim().split(/\s+/)[0] || ''; }
  function ehSofia(x){ var sd = x.sender || {}; return x.message_type === 1 && !x.private && (sd.type === 'agent_bot' || /sofia/i.test(String(sd.name || sd.available_name || ''))); }
  function textoDa(x){
    var t = String(x.content || '').trim(); if (t) return { t: t, mudo: false };
    var a = (x.attachments || [])[0], tp = a && a.file_type;
    return { t: tp === 'audio' ? 'Áudio' : tp === 'image' ? 'Foto' : tp === 'video' ? 'Vídeo' : a ? 'Anexo' : 'Mensagem', mudo: true };
  }
  function quemDa(x, nomeContato){
    var sd = x.sender || {};
    if (x.private) return 'Nota · ' + (primeiro(sd.available_name || sd.name) || 'equipe');
    if (ehSofia(x)) return 'Sofia';
    if (x.message_type === 1) return primeiro(sd.available_name || sd.name) || 'Equipe';
    return primeiro(nomeContato) || 'Paciente';
  }
  function ultimaDa(lista){
    var l = Array.isArray(lista) ? lista : [];
    for (var i = l.length - 1; i >= 0; i--) if (l[i] && (l[i].message_type === 0 || l[i].message_type === 1)) return l[i];
    return null;
  }
  function nomeDe(c){ return String((c && c.meta && c.meta.sender && c.meta.sender.name) || '').trim(); }
  function porNome(todas){
    var m = {}, l = Array.isArray(todas) ? todas : [];
    for (var i = 0; i < l.length; i++) { var n = nomeDe(l[i]).toLowerCase(); if (n) m[n] = m[n] ? 'dup' : l[i]; }
    return m;
  }
  return { hhmm: hhmm, primeiro: primeiro, ehSofia: ehSofia, textoDa: textoDa, quemDa: quemDa, ultimaDa: ultimaDa, nomeDe: nomeDe, porNome: porNome };
`;

/**
 * A cola com o DOM. Entra no MESMO bloco do modo, por isso usa `cwApi()` e `loja()`. Só lê.
 */
export const GLUE_PREVIA_JS = String.raw`
  var pvOuvindo = false, pvTimer = 0, pvLinha = null, pvCaixa = null, pvCache = {}, pvQtd = 0, pvVoo = {};
  function pvNo(tag, cls, txt){ var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function pvEsconder(){
    if (pvTimer) clearTimeout(pvTimer);
    pvTimer = 0; pvLinha = null; pvEsconderCaixa();
  }
  // as mensagens da conversa, guardadas por 60 s (no máximo 40 conversas na memória)
  function pvMensagens(id){
    var c = pvCache[id]; if (c && Date.now() - c.t < 60000) return Promise.resolve(c.m);
    if (pvVoo[id]) return pvVoo[id]; // o mesmo pedido já está no ar: todo mundo espera o MESMO GET (passar o mouse por cima da mesma linha não dispara outro)
    var p = cwApi('GET', 'conversations/' + id + '/messages').then(function(r){
      var m = r && Array.isArray(r.payload) ? r.payload : [];
      delete pvVoo[id];
      if (pvQtd >= 40) { pvCache = {}; pvQtd = 0; }
      if (!pvCache[id]) pvQtd++;
      pvCache[id] = { t: Date.now(), m: m }; return m;
    }, function(e){ delete pvVoo[id]; throw e; });
    pvVoo[id] = p; return p;
  }
  function pvMostrar(linha){
    var h = linha.querySelector('h4'); if (!h) return;
    var s = loja(), todas = s && s.getters && s.getters.getAllConversations, c = LPV.porNome(todas)[String(h.textContent || '').trim().toLowerCase()];
    if (!c || c === 'dup') return;
    var r = linha.getBoundingClientRect(), cx = pvNo('div'); cx.id = 'dd-pv'; cx.setAttribute('role', 'tooltip');
    cx.appendChild(pvNo('div', 'vz', 'Carregando…'));
    cx.style.left = Math.max(8, Math.min(r.right + 8, (window.innerWidth || 1024) - 310)) + 'px';
    cx.style.top = Math.max(8, Math.min(r.top + 4, (window.innerHeight || 768) - 120)) + 'px';
    pvEsconderCaixa(); pvCaixa = cx; document.body.appendChild(cx);
    pvMensagens(c.id).then(function(ms){
      if (pvCaixa !== cx) return;
      while (cx.firstChild) cx.removeChild(cx.firstChild);
      var x = LPV.ultimaDa(ms);
      if (!x) { cx.appendChild(pvNo('div', 'vz', 'Ainda sem mensagens')); return; }
      var hd = pvNo('div', 'h'), tt = LPV.textoDa(x);
      hd.appendChild(pvNo('b', '', LPV.quemDa(x, LPV.nomeDe(c)))); hd.appendChild(pvNo('span', '', LPV.hhmm(x.created_at)));
      cx.appendChild(hd); cx.appendChild(pvNo('div', 'tx' + (tt.mudo ? ' m' : ''), tt.t));
    }, function(){
      if (pvCaixa !== cx) return;
      while (cx.firstChild) cx.removeChild(cx.firstChild);
      cx.appendChild(pvNo('div', 'vz', 'Não deu para carregar agora'));
    });
  }
  function pvEsconderCaixa(){ var velhos = document.querySelectorAll('#dd-pv'); for (var i = 0; i < velhos.length; i++) if (velhos[i].parentNode) velhos[i].parentNode.removeChild(velhos[i]); pvCaixa = null; }
  function pvSobre(ev){
    var l = ev.target && ev.target.closest ? ev.target.closest('.conversations-list .conversation') : null;
    if (l === pvLinha) return;
    pvEsconder(); if (!l) return;
    pvLinha = l; pvTimer = setTimeout(function(){ pvTimer = 0; if (pvLinha === l) pvMostrar(l); }, 450);
  }
  function pvAtualizar(){
    if (pvOuvindo) return;
    // celular e tela de toque não têm «passar o mouse»: nada a escutar
    if (window.matchMedia && !window.matchMedia('(hover: hover)').matches) return;
    pvOuvindo = true;
    document.addEventListener('mouseover', pvSobre, true); document.addEventListener('scroll', pvEsconder, true); document.addEventListener('mousedown', pvEsconder, true);
  }
  function pvLimpar(){
    if (pvOuvindo) { document.removeEventListener('mouseover', pvSobre, true); document.removeEventListener('scroll', pvEsconder, true); document.removeEventListener('mousedown', pvEsconder, true); }
    pvOuvindo = false; pvEsconder(); pvCache = {}; pvQtd = 0; pvVoo = {};
  }
`;

/** O que entra no `menu.js` no lugar de `__PACOTE2__`: as funções puras (`LPV`) e a cola com o DOM. */
export const logicaPreviaJs = () => `var LPV = (function(){${LOGICA_PREVIA_JS}})();${GLUE_PREVIA_JS}`;
