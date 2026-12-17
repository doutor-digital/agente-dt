/**
 * «Por que não foi enviada?» na tela da conversa (modo WhatsApp do CRM), pedido do João em 17/12/2026: «tem que ter os logs ao clicar em exclamação, ao passar por cima».
 *
 * Caso real: conta 1, conversa 3106, mensagem 63115 — `external_error = "130472: User's number is part of an experiment"`. A secretária via um «!» vermelho que não mostrava nada
 * e um ⚠ «Falha ao enviar» que, ao passar o mouse, mostrava o texto CRU em inglês.
 *
 * O que muda (SÓ LEITURA, nada é enviado e nada é gravado):
 *  - passar o mouse OU tocar no «!» vermelho e no ⚠ do Chatwoot abre a mesma caixinha: «Motivo», «O que fazer» e, em letra pequena, o código + o texto original (botão Copiar, para o suporte);
 *  - o clique no «!» continua abrindo o menu «Reenviar pelo …» de antes, agora com o motivo dentro dele (celular: o toque abre o menu);
 *  - o texto cru em inglês do ⚠ fica escondido (só depois de este bloco ligar; se ele falhar, o texto de antes continua lá);
 *  - fecha com clique fora, Esc ou rolando a conversa.
 * O erro vem da loja do Vue (`content_attributes.external_error` da mensagem, a mesma que desenha o «!»); se a loja não tiver, lê o texto do DOM do `MessageError` do Chatwoot.
 * A tradução mora em `falha-envio-motivo.ts` (uma tabela só, reaproveitada pelo servidor).
 * O «!» também aparece quando a mensagem NÃO falhou mas a entrega não foi confirmada (sem `source_id` há mais de 1 min): aí o texto é «ainda sem confirmação» e não manda reenviar.
 *
 * Chave: vale nas contas do modo WhatsApp. `CHATWOOT_MOTIVO_FALHA_CONTAS` (opcional) restringe: `2,5` só nessas; definida e vazia = desligado.
 * Bloco INDEPENDENTE dentro do modo (`try{}catch{}` em cada ponto de chamada); seletores do Chatwoot 4.19.1 que falham «aberto» (sem efeito, nunca sem tela).
 * Ouvintes só na `window` e só enquanto o bloco está ligado.
 */
import { logicaMotivoFalhaCliente } from './falha-envio-motivo.js';

const P = 'html[data-dd-wa][data-dd-mf]';

/** Lê `CHATWOOT_MOTIVO_FALHA_CONTAS`. `null` = ausente (vale em todas as contas do modo); lista (talvez vazia) = só nessas. */
export function motivoFalhaContas(env: NodeJS.ProcessEnv = process.env): number[] | null {
  const bruto = env.CHATWOOT_MOTIVO_FALHA_CONTAS;
  if (bruto === undefined) return null;
  const ids = String(bruto)
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^[1-9]\d{0,9}$/.test(s))
    .map(Number);
  return [...new Set(ids)].sort((a, b) => a - b);
}

export const CSS_MOTIVO_FALHA = `
${P}{--dd-mf-erro:#c62f2f;--dd-mf-sutil:#54656f}
${P} body.dark,${P}[data-wap-escuro] body{--dd-mf-erro:#ff9a95;--dd-mf-sutil:rgba(255,255,255,.6)}
${P} .message-bubble-container .text-n-ruby-11 .relative.group > div.absolute{display:none!important}
${P} [data-dd-mf-caixa]{position:fixed;z-index:9040;box-sizing:border-box;width:min(330px,calc(100vw - 16px));max-height:calc(100vh - 16px);overflow:auto;padding:14px 16px 12px;border-radius:12px;background:var(--dd-wa-lista,#fff);color:var(--dd-wa-texto,#111b21);border:1px solid var(--dd-wa-borda,#d8dee4);box-shadow:0 8px 28px rgba(17,27,33,.22);font:400 13.5px/1.45 var(--dd-wa-fonte,"Helvetica Neue",Helvetica,Arial,sans-serif)}
${P} [data-dd-mf-caixa][hidden]{display:none}
${P} [data-dd-mf-caixa] h3{margin:0 0 8px;font-size:14px;line-height:1.3;color:var(--dd-mf-erro);font-weight:700}
${P} [data-dd-mf-caixa] .rot{display:block;margin-bottom:2px;font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--dd-mf-sutil)}
${P} [data-dd-mf-caixa] .bloco{margin:0 0 10px}
${P} [data-dd-mf-caixa] ul{margin:2px 0 0;padding-left:18px;list-style:disc}
${P} [data-dd-mf-caixa] li{margin:2px 0}
${P} [data-dd-mf-caixa] .tec{display:flex;gap:8px;align-items:flex-start;justify-content:space-between;padding-top:8px;border-top:1px solid var(--dd-wa-borda,#e3e7eb)}
${P} [data-dd-mf-caixa] code{font:11.5px ui-monospace,Menlo,Consolas,monospace;color:var(--dd-mf-sutil);word-break:break-word;user-select:text}
${P} [data-dd-mf-caixa] button{flex:none;min-height:28px;padding:3px 10px;border:1px solid var(--dd-wa-borda,#d8dee4);border-radius:6px;background:var(--dd-wa-hover,#f0f2f5);color:inherit;font-size:11.5px;cursor:pointer}
${P} [data-dd-mf-caixa] button:focus-visible{outline:2px solid var(--dd-wa-foco,#0F7A43)}
${P} [data-dd-nao-saiu-pop]{width:300px;background:var(--dd-wa-lista,#fff);border:1px solid var(--dd-wa-borda,transparent)}
${P} [data-dd-nao-saiu-pop] [data-dd-mf-motivo]{margin:6px 0 10px;font-size:13px;line-height:1.4}
${P} [data-dd-nao-saiu-pop] [data-dd-mf-motivo] b{display:block;margin:6px 0 2px;font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:var(--dd-mf-sutil)}
${P} [data-dd-nao-saiu-pop] [data-dd-mf-motivo] code{display:block;margin-top:6px;font:11px ui-monospace,Menlo,Consolas,monospace;color:var(--dd-mf-sutil);word-break:break-word}
`.trim();

/**
 * A cola com o DOM. Entra no MESMO bloco do modo (`__MOTIVO__`) e usa o que ele já tem: `ligado`, `contaDaUrl`, `conversa`.
 * Nada de MutationObserver próprio: a marca `data-dd-mf` e a limpeza acontecem na passada do modo (`atualizarMotivoFalha`).
 */
export const GLUE_MOTIVO_FALHA_JS = String.raw`
  var mfAtivo = false, mfCaixa = null, mfFixa = false, mfAlvo = null, mfOuvintes = false, mfFecharT = 0, MF_BOLHA = '[data-dd-nao-saiu-bolha]', MF_TRIANGULO = '.message-bubble-container .text-n-ruby-11 .relative.group';
  function mfLigado(){ var c = contaDaUrl(); return ligado() && (MF_CONTAS === null || (c !== null && MF_CONTAS.indexOf(c) >= 0)); }
  function mfEl(tag, cls, t){ var e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; }
  // o erro da mensagem: 1º a loja do Vue (a mesma que marca o «!»); 2º o texto que o próprio Chatwoot desenha no ⚠. falhou = status «failed»
  function mfInfo(c){
    var r = { cru: '', falhou: true };
    try {
      var chat = conversa(), id = c && c.getAttribute ? c.getAttribute('data-message-id') : null;
      if (chat && chat.messages && id) {
        for (var k = 0; k < chat.messages.length; k++) {
          var m = chat.messages[k]; if (String(m.id) !== id) continue;
          r.falhou = m.status === 'failed' || m.status === 3;
          var ca = m.content_attributes;
          if (typeof ca === 'string') { try { ca = JSON.parse(ca); } catch (e) { ca = null; } }
          var er = ca && (ca.external_error || ca.externalError);
          if (typeof er === 'string' && er) { r.cru = er; return r; }
          break;
        }
      }
    } catch (e) {}
    try { var d = c && c.querySelector && c.querySelector('.text-n-ruby-11 .relative.group > div.absolute'); if (d) r.cru = txt(d); } catch (e) {}
    return r;
  }
  function mfMotivo(c){ var i = mfInfo(c); return LMF.traduzir(i.cru, i.falhou); }
  function mfPintar(cx, mot){
    while (cx.firstChild) cx.removeChild(cx.firstChild);
    cx.appendChild(mfEl('h3', '', '⚠ Por que não foi enviada'));
    var b1 = mfEl('div', 'bloco'); b1.appendChild(mfEl('span', 'rot', 'Motivo')); b1.appendChild(document.createTextNode(mot.porque)); cx.appendChild(b1);
    var b2 = mfEl('div', 'bloco'); b2.appendChild(mfEl('span', 'rot', 'O que fazer'));
    var ul = mfEl('ul'); for (var i = 0; i < mot.fazer.length; i++) ul.appendChild(mfEl('li', '', mot.fazer[i]));
    b2.appendChild(ul); cx.appendChild(b2);
    var tec = mfEl('div', 'tec'); tec.appendChild(mfEl('code', '', mot.tecnico));
    var bt = mfEl('button', '', 'Copiar'); bt.type = 'button'; bt.setAttribute('data-dd-mf-copiar', '1'); tec.appendChild(bt); cx.appendChild(tec);
  }
  function mfCaixaNo(){
    if (mfCaixa) return mfCaixa;
    mfCaixa = mfEl('div'); mfCaixa.setAttribute('data-dd-mf-caixa', '1'); mfCaixa.setAttribute('role', 'dialog'); mfCaixa.setAttribute('aria-label', 'Por que não foi enviada'); mfCaixa.hidden = true;
    document.body.appendChild(mfCaixa); return mfCaixa;
  }
  function mfEsconder(){ clearTimeout(mfFecharT); if (mfCaixa) mfCaixa.hidden = true; mfAlvo = null; }
  // sair do ícone fecha com 250 ms de atraso: dá tempo de o mouse atravessar a folga até a caixa (e chegar no «Copiar»); entrar de novo no ícone ou na caixa cancela
  function mfAgendarFechar(){ clearTimeout(mfFecharT); mfFecharT = setTimeout(function(){ if (!mfFixa) mfEsconder(); }, 250); }
  function mfMostrar(g){
    var cx = mfCaixaNo(); mfPintar(cx, mfMotivo(g.c)); cx.hidden = false; mfAlvo = g.alvo;
    var r = g.alvo.getBoundingClientRect(), w = cx.offsetWidth || 330, h = cx.offsetHeight || 200, W = window.innerWidth || 360, H = window.innerHeight || 640, x, y;
    // nunca por cima do próprio ícone (o mouse cairia na caixa e ela não fecharia): em cima, senão embaixo, senão ao lado
    if (g.lado === 'esq') { x = r.left - w - 10; y = r.top - 12; if (x < 8) x = r.right + 10; }
    else if (r.top - h - 8 >= 8) { x = r.right - w; y = r.top - h - 8; }
    else if (r.bottom + h + 8 <= H - 8) { x = r.right - w; y = r.bottom + 8; }
    else { x = r.left - w - 8; if (x < 8) x = r.right + 8; y = r.top - h / 2; }
    cx.style.left = Math.max(8, Math.min(x, W - w - 8)) + 'px'; cx.style.top = Math.max(8, Math.min(y, H - h - 8)) + 'px';
  }
  function mfGatilho(el){
    if (!el || !el.closest) return null;
    var b = el.closest(MF_BOLHA); if (b) { var cb = b.closest('.message-bubble-container'); return cb ? { alvo: b, lado: 'esq', c: cb } : null; }
    var t = el.closest(MF_TRIANGULO); if (t) { var ct = t.closest('.message-bubble-container'); return ct ? { alvo: t, lado: 'dir', c: ct } : null; }
    return null;
  }
  // o bloco «Motivo / O que fazer / código» que entra no menu «Reenviar pelo …» do «!» (chamado por abrirNaoSaiu)
  function mfBlocoMenu(c){
    if (!mfLigado() || !document.documentElement.hasAttribute('data-dd-mf')) return null;
    var mot = mfMotivo(c), d = mfEl('div'); d.setAttribute('data-dd-mf-motivo', '1');
    d.appendChild(mfEl('b', '', 'Motivo')); d.appendChild(document.createTextNode(mot.porque));
    d.appendChild(mfEl('b', '', 'O que fazer')); d.appendChild(document.createTextNode(mot.fazer.join(' ')));
    d.appendChild(mfEl('code', '', mot.tecnico));
    return d;
  }
  // celular/tablet (sem mouse): o «hover» que o navegador inventa no toque não abre a caixa (ela cairia por cima do ícone tocado); lá vale o toque (clique)
  function mfSemMouse(){ try { return !!(window.matchMedia && window.matchMedia('(any-hover: none)').matches); } catch (x) { return false; } }
  function mfSobre(e){ try { if (mfFixa || !mfLigado() || mfSemMouse()) return; if (mfCaixa && !mfCaixa.hidden && mfCaixa.contains && mfCaixa.contains(e.target)) { clearTimeout(mfFecharT); return; } var g = mfGatilho(e.target); if (g) { clearTimeout(mfFecharT); if (!(mfAlvo === g.alvo && mfCaixa && !mfCaixa.hidden)) mfMostrar(g); } } catch (x) {} }
  function mfSai(e){
    try {
      if (mfFixa || !mfCaixa || mfCaixa.hidden) return;
      var p = e.relatedTarget, g = mfGatilho(e.target), dentro = !!(mfCaixa.contains && mfCaixa.contains(e.target));
      if (!g && !dentro) return;
      // saiu do ícone para a caixa, ou da caixa de volta para o ícone: fica; saiu para qualquer outro lugar: fecha (com o atraso)
      if (p && ((mfCaixa.contains && mfCaixa.contains(p)) || (mfAlvo && mfAlvo.contains && mfAlvo.contains(p)))) return;
      mfAgendarFechar();
    } catch (x) {}
  }
  function mfClique(e){
    try {
      if (!mfLigado()) return;
      var t = e.target;
      var cp = t && t.closest ? t.closest('[data-dd-mf-copiar]') : null;
      if (cp) {
        var code = mfCaixa && mfCaixa.querySelector ? mfCaixa.querySelector('code') : null, v = code ? txt(code) : '';
        try { if (v && navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(v); } catch (x) {}
        cp.textContent = 'Copiado'; setTimeout(function(){ cp.textContent = 'Copiar'; }, 1200); return;
      }
      var g = mfGatilho(t);
      if (g && g.lado === 'dir') { if (mfFixa && mfAlvo === g.alvo) { mfFixa = false; mfEsconder(); } else { mfFixa = true; mfMostrar(g); } return; }
      if (g && g.lado === 'esq') { mfFixa = false; mfEsconder(); return; } // o «!» abre o menu «Reenviar pelo …», que já traz o motivo
      if (mfCaixa && !mfCaixa.hidden && !(mfCaixa.contains && mfCaixa.contains(t))) { mfFixa = false; mfEsconder(); }
    } catch (x) {}
  }
  function mfTecla(e){ try { if (e.key === 'Escape' && mfCaixa && !mfCaixa.hidden) { mfFixa = false; mfEsconder(); } } catch (x) {} }
  function mfRolou(e){ try { if (!mfCaixa || mfCaixa.hidden) return; if (e && e.target && mfCaixa.contains && mfCaixa.contains(e.target)) return; mfFixa = false; mfEsconder(); } catch (x) {} } // rolar DENTRO da caixa (celular, janela baixa) não a fecha
  function mfLigarOuvintes(){
    if (mfOuvintes || !window.addEventListener) return; mfOuvintes = true;
    window.addEventListener('mouseover', mfSobre, true); window.addEventListener('mouseout', mfSai, true);
    window.addEventListener('click', mfClique, true); window.addEventListener('keydown', mfTecla, true);
    window.addEventListener('scroll', mfRolou, { capture: true, passive: true });
  }
  function limparMotivoFalha(){
    if (mfOuvintes && window.removeEventListener) {
      window.removeEventListener('mouseover', mfSobre, true); window.removeEventListener('mouseout', mfSai, true);
      window.removeEventListener('click', mfClique, true); window.removeEventListener('keydown', mfTecla, true);
      window.removeEventListener('scroll', mfRolou, { capture: true });
    }
    clearTimeout(mfFecharT); mfOuvintes = false; mfFixa = false; mfAlvo = null;
    if (mfCaixa && mfCaixa.parentNode) mfCaixa.parentNode.removeChild(mfCaixa); mfCaixa = null;
    document.documentElement.removeAttribute('data-dd-mf');
  }
  // chamada em TODA passada do modo
  function atualizarMotivoFalha(){
    if (!mfLigado()) { if (mfAtivo) { mfAtivo = false; limparMotivoFalha(); } return; }
    mfAtivo = true; mfLigarOuvintes();
    var h = document.documentElement; if (!h.hasAttribute('data-dd-mf')) h.setAttribute('data-dd-mf', '1');
    if (mfCaixa && !mfCaixa.hidden && mfAlvo && mfAlvo.isConnected === false) { mfFixa = false; mfEsconder(); }
  }
`;

/** O bloco inteiro (dados da tabela + cola). `__MOTIVO__` no `menu.js` do modo recebe isto. */
export const logicaMotivoFalhaJs = (env: NodeJS.ProcessEnv = process.env): string =>
  `var MF_CONTAS = ${JSON.stringify(motivoFalhaContas(env))}; var LMF = (function(){${logicaMotivoFalhaCliente()}})();${GLUE_MOTIVO_FALHA_JS}`;
