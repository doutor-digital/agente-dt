/**
 * A bolinha do ícone «Grupos» do menu do CRM (15/12/2026): o total de mensagens novas de grupo PARA ESTA PESSOA, separado dos pacientes. Só ela: nada entra nas «não lidas» da lista nem no som dos pacientes
 * (os grupos nem passam pelo Chatwoot). O número é guardado em `window.__ddGruposN` (o trilho do modo WhatsApp o desenha no ícone «Grupos» entre os canais) e em `data-n` no item do menu aberto.
 *
 * Quem pergunta: `GET /api/public/grupos/nao-lidas` a cada 30 s com a aba à vista (o servidor guarda 8 s), com o login do Chatwoot da própria pessoa (cookie `cw_d_session_info` → X-CW-Token/Client/Uid,
 * só para este servidor). A tela «Grupos» também avisa por postMessage (`grupos:nao-lidas`) quando a pessoa acaba de ler, para a bolinha não esperar o próximo pedido.
 *
 * Cuidados (cada um tem teste): SÓ nas contas de `CONTAS` (as contas com a chave `chatwoot-grupos` ligada; vazio = o bloco nem entra no `menu.js`); 404/401/403 calam por 5 min, erro de rede por 1 min;
 * bloco INDEPENDENTE (`;try{ … }catch(e){}`); só visual: nada é gravado.
 */
// String.raw: o que está aqui é o JavaScript que o navegador recebe. Sem crases nem «${» aqui dentro.
const GRUPOS_JS = String.raw`(function(){
  if (window.top !== window || window.__gruposMenuDD) return; window.__gruposMenuDD = 1;
  var AGENTE = __AGENTE__, CONTAS = __CONTAS__, PEDIR_MS = 30000, CALAR_MS = 300000, RECUO_MS = 60000, ESTILO = 'data-dd-grupos-estilo';
  var calarAte = 0, pedindo = false, ultimaConta = null;
  window.__ddGruposN = 0;
  function sessao(){
    var m = document.cookie.match(/(?:^|; )cw_d_session_info=([^;]*)/); if (!m) return null;
    try { var j = JSON.parse(decodeURIComponent(m[1])); return j['access-token'] && j.client && j.uid ? { token: j['access-token'], client: j.client, uid: j.uid } : null; } catch (e) { return null; }
  }
  function contaDaUrl(){ var m = location.pathname.match(/\/accounts\/(\d+)/); return m ? m[1] : null; }
  function ligado(){ var c = contaDaUrl(); return c !== null && CONTAS.indexOf(Number(c)) >= 0; }
  function rotulo(n){ return n > 99 ? '99+' : String(n); }
  function css(){
    // a bolinha no item do menu ABERTO (no trilho fechado quem a desenha é o ícone «Grupos» do modo WhatsApp)
    return 'aside a[href="#grupos"][data-n]{position:relative}'
      + 'aside a[href="#grupos"][data-n]::after{content:attr(data-n);margin-left:auto;min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:#25d366;color:#fff;font:600 11px/18px system-ui,sans-serif;text-align:center}';
  }
  function garantirEstilo(){
    if (document.querySelector('style[' + ESTILO + ']')) return;
    var st = document.createElement('style'); st.setAttribute(ESTILO, '1'); st.textContent = css();
    (document.head || document.documentElement).appendChild(st);
  }
  function aplicar(n){
    window.__ddGruposN = n;
    var as = document.querySelectorAll('aside a[href="#grupos"]');
    for (var i = 0; i < as.length; i++) {
      if (n > 0) { if (as[i].getAttribute('data-n') !== rotulo(n)) as[i].setAttribute('data-n', rotulo(n)); }
      else if (as[i].hasAttribute('data-n')) as[i].removeAttribute('data-n');
    }
  }
  function pedir(){
    var c = contaDaUrl();
    if (c !== ultimaConta) { ultimaConta = c; calarAte = 0; aplicar(0); } // trocou de clínica: a bolinha da outra não vale
    if (pedindo || !ligado() || document.visibilityState !== 'visible' || Date.now() < calarAte) return;
    var s = sessao(); if (!s) return;
    garantirEstilo();
    pedindo = true;
    var teto = setTimeout(function(){ pedindo = false; }, 12000), init = { headers: { 'X-CW-Token': s.token, 'X-CW-Client': s.client, 'X-CW-Uid': s.uid } };
    if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) init.signal = AbortSignal.timeout(12000);
    fetch(AGENTE + '/api/public/grupos/nao-lidas?conta=' + c, init)
      .then(function(r){
        if (r.status === 404 || r.status === 401 || r.status === 403) { calarAte = Date.now() + CALAR_MS; aplicar(0); return null; }
        if (!r.ok) { calarAte = Date.now() + RECUO_MS; return null; }
        return r.json();
      })
      .then(function(j){ if (j && typeof j.total === 'number' && j.total >= 0 && contaDaUrl() === c) aplicar(Math.floor(j.total)); })
      .catch(function(){ calarAte = Date.now() + RECUO_MS; })
      .then(function(){ clearTimeout(teto); pedindo = false; });
  }
  // a tela «Grupos» (o iframe do menu, deste servidor) avisa o total na hora em que a pessoa lê
  window.addEventListener('message', function(ev){
    if (ev.origin !== AGENTE || !ev.data || ev.data.event !== 'grupos:nao-lidas' || !ligado()) return;
    var doGrupos = Array.prototype.some.call(document.querySelectorAll('iframe'), function(f){ return f.contentWindow === ev.source && String(f.src).indexOf(AGENTE + '/funil/grupos') === 0; });
    if (doGrupos && typeof ev.data.total === 'number' && ev.data.total >= 0) aplicar(Math.floor(ev.data.total));
  });
  // o menu do Chatwoot redesenha: a bolinha volta sozinha a cada passada
  setInterval(function(){ try { if (ligado()) aplicar(window.__ddGruposN || 0); } catch (e) {} }, 2000);
  setInterval(function(){ try { pedir(); } catch (e) {} }, PEDIR_MS);
  setTimeout(function(){ try { pedir(); } catch (e) {} }, 3000);
})();`;

/** Só para o teste ler o script sem passar pela chave. */
export function _gruposMenuJsSemChave(origem: string, contas: readonly number[] = [1]): string {
  return GRUPOS_JS.split('__AGENTE__').join(origem).split('__CONTAS__').join(JSON.stringify(contas.filter((c) => Number.isInteger(c) && c > 0)));
}

/** O bloco do `menu.js`, ou '' (vazio = o `menu.js` não muda um byte) sem nenhuma conta com a chave `chatwoot-grupos` ligada. `origem` já vem em JSON (como nos outros blocos); `contas` são as MESMAS do item do menu. */
export function gruposMenuJs(origem: string, contas: readonly number[]): string {
  const validas = contas.filter((c) => Number.isInteger(c) && c > 0);
  return validas.length ? _gruposMenuJsSemChave(origem, validas) : '';
}
