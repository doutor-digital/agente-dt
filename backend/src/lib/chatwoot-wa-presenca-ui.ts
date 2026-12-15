/**
 * A TELA do «digitando…» e do «online» (15/12/2026), só na aparência «WhatsApp Web» (`html[data-dd-wap]`) e só nas conversas do número NÃO oficial:
 *  - na LISTA, enquanto o paciente digita (ou grava áudio), o lugar da prévia da última mensagem vira «digitando…» em verde (a conversa aberta fica de fora: ela mostra no topo);
 *  - no TOPO da conversa aberta, ao lado do nome: «digitando…» (verde), «gravando áudio…» (verde) ou «online» (cinza).
 *
 * O dado vem de `GET /api/public/wa/presenca` (controllers/wa-presenca.controller.ts), com o login do Chatwoot de quem está na tela (o MESMO esquema da seção «Paciente»:
 * cookie `cw_d_session_info` → X-CW-Token/Client/Uid, só para este servidor). O servidor devolve só `{ conversas: { "<id>": "digitando" | "gravando" | "online" } }`;
 * quem não está no mapa não tem nada desenhado (o estado vale poucos segundos no servidor e a tela ainda descarta a resposta velha).
 *
 * Cuidados (cada um tem teste):
 *  - SÓ VISUAL e SÓ LÊ: nada é gravado; todo texto entra por `textContent`; as marcas são atributos próprios (`data-dd-pres-*`) e o «desligar» as tira;
 *  - só pede ao servidor com a aba à vista, na conta da chave e na aparência «WhatsApp Web»; sem resposta boa em 15 s some tudo; «desligado» (404) para de pedir por 5 min;
 *  - a linha da lista é ligada à conversa pelo NOME no estado do Chatwoot (como o resto da aparência); nome repetido na lista = nada é marcado (nunca o paciente errado);
 *  - Chave: o bloco SÓ entra no `menu.js` quando `CHATWOOT_WA_PRESENCA_CONTAS` tem alguma conta, e a lista de contas vai dentro do script (o `menu.js` é de TODAS as contas;
 *    conta fora da lista nunca pede nem desenha nada). Bloco INDEPENDENTE (`;try{ … }catch(e){}`).
 */
import { contasDaPresencaWa } from './chatwoot-wa-presenca.js';

// String.raw: o que está aqui é o JavaScript que o navegador recebe. Sem crases nem «${» aqui dentro.
const PRESENCA_JS = String.raw`(function(){
  if (window.top !== window || window.__waPresencaDD) return; window.__waPresencaDD = 1;
  var AGENTE = __AGENTE__, CONTAS = __CONTAS__, ESTILO = 'data-dd-pres-estilo', MARCA_LINHA = 'data-dd-pres-dig', ID_TOPO = 'dd-pres-status';
  var PEDIR_MS = 4000, PASSAR_MS = 1500, VALE_MS = 15000, DESLIGADO_MS = 300000, RECUO_MS = 60000, RECUO_REDE_MS = 15000;
  var ultima = { conta: null, em: 0, mapa: {} }, pedindo = false, calarAte = 0, seq = 0, aplicada = 0;
  var INSCREVER_MS = 600000, TETO_INSCRICOES = 40, inscritas = {}, calarInscreverAte = 0;

  function sessao(){
    var m = document.cookie.match(/(?:^|; )cw_d_session_info=([^;]*)/); if (!m) return null;
    try { var j = JSON.parse(decodeURIComponent(m[1])); return j['access-token'] && j.client && j.uid ? { token: j['access-token'], client: j.client, uid: j.uid } : null; } catch (e) { return null; }
  }
  function contaDaUrl(){ var m = location.pathname.match(/\/accounts\/(\d+)/); return m ? m[1] : null; }
  function idDaUrl(){ var m = location.pathname.match(/\/conversations\/(\d+)/); return m ? Number(m[1]) : 0; }
  function ligado(){ var c = contaDaUrl(); return document.documentElement.hasAttribute('data-dd-wap') && c !== null && CONTAS.indexOf(Number(c)) >= 0; }

  function css(){
    var R = 'html[data-dd-wap]';
    return R + ' .dd-pres-status{font:400 13px/18px var(--wa-fonte,"Segoe UI",Helvetica,Arial,sans-serif);color:var(--wa-sub,#667781);margin-left:8px;white-space:nowrap;flex-shrink:0}'
      + R + ' .dd-pres-status[data-dig]{color:#25d366}'
      + R + ' .conversations-list div.leading-6[' + MARCA_LINHA + ']{font-size:0!important}'
      + R + ' .conversations-list div.leading-6[' + MARCA_LINHA + '] > *{display:none!important}'
      + R + ' .conversations-list div.leading-6[' + MARCA_LINHA + ']::before{content:"digitando…"!important;font-size:14px!important;color:#25d366!important;background:none!important;padding:0!important}'
      + R + ' .conversations-list div.leading-6[' + MARCA_LINHA + '="g"]::before{content:"gravando áudio…"!important}';
  }
  function garantirEstilo(){
    if (document.querySelector('style[' + ESTILO + ']')) return;
    var st = document.createElement('style'); st.setAttribute(ESTILO, '1'); st.textContent = css();
    (document.head || document.documentElement).appendChild(st);
  }
  function marca(el, at, v){ if (!el) return; if (v === null || v === false) { if (el.hasAttribute(at)) el.removeAttribute(at); } else if (el.getAttribute(at) !== String(v)) el.setAttribute(at, String(v)); }

  function loja(){ var a = document.querySelector('#app'); return a && a.__vue_app__ && a.__vue_app__.config.globalProperties.$store; }
  function conversas(){ var s = loja(), cs = s && s.getters && s.getters.getAllConversations; return Array.isArray(cs) ? cs : []; }
  function nomeDe(c){ var s = c && c.meta && c.meta.sender; return String((s && s.name) || '').trim().toLowerCase(); }
  /** nome → conversa; o nome que aparece em mais de uma conversa carregada vale «dup» e nunca é marcado */
  function porNome(){ var cs = conversas(), m = {}; for (var i = 0; i < cs.length; i++) { var n = nomeDe(cs[i]); if (!n) continue; m['n:' + n] = m['n:' + n] ? 'dup' : cs[i]; } return m; }

  function estadoDe(id){ var e = ultima.mapa[String(id)]; return e === 'digitando' || e === 'gravando' || e === 'online' ? e : null; }
  function mapaVale(){ return ultima.em && Date.now() - ultima.em <= VALE_MS && String(ultima.conta) === String(contaDaUrl()); }

  function limpar(){
    [].forEach.call(document.querySelectorAll('[' + MARCA_LINHA + ']'), function(e){ e.removeAttribute(MARCA_LINHA); });
    var st = document.getElementById(ID_TOPO); if (st) st.remove();
  }

  function passarLista(vale){
    var m = vale ? porNome() : {}, linhas = document.querySelectorAll('.conversations-list .relative.flex.items-start'), aberta = idDaUrl();
    for (var i = 0; i < linhas.length; i++) {
      var h = linhas[i].querySelector('h4'), pv = linhas[i].querySelector('div.leading-6'); if (!pv) continue;
      // a linha pelo ENDEREÇO da conversa, quando ela tem o link; senão pelo nome (e nome repetido não marca ninguém)
      var a = linhas[i].querySelector('a[href*="/conversations/"]'), idl = a && /\/conversations\/(\d+)/.exec(String(a.getAttribute('href') || '')), c = null;
      if (idl) { var cs = conversas(); for (var k = 0; k < cs.length; k++) if (cs[k].id === Number(idl[1])) { c = cs[k]; break; } }
      else { c = h ? m['n:' + String(h.textContent || '').trim().toLowerCase()] : null; if (c === 'dup') c = null; }
      if (!vale) c = null;
      var e = c && c.id !== aberta ? estadoDe(c.id) : null;
      marca(pv, MARCA_LINHA, e === 'digitando' ? 'd' : e === 'gravando' ? 'g' : null);
    }
  }

  function passarTopo(vale){
    var id = idDaUrl(), c = null, cs = conversas(), i;
    for (i = 0; i < cs.length; i++) if (cs[i].id === id) { c = cs[i]; break; }
    var e = vale && c ? estadoDe(c.id) : null, nome = null, st = document.getElementById(ID_TOPO);
    if (e) {
      var alvo = document.querySelector('.conversation-details-wrap span.text-sm.font-medium.truncate');
      if (alvo && String(alvo.textContent || '').trim().toLowerCase() === nomeDe(c)) nome = alvo; // o nome do topo tem de ser o do paciente desta conversa
    }
    if (!e || !nome) { if (st) st.remove(); return; }
    if (!st || st.previousElementSibling !== nome) { if (st) st.remove(); st = document.createElement('span'); st.id = ID_TOPO; st.className = 'dd-pres-status'; nome.insertAdjacentElement('afterend', st); }
    var t = e === 'digitando' ? 'digitando…' : e === 'gravando' ? 'gravando áudio…' : 'online';
    if (st.textContent !== t) st.textContent = t;
    marca(st, 'data-dig', e === 'online' ? null : '');
  }

  // Fase B: ao ABRIR uma conversa, pede ao servidor o «parou de digitar» invisível que inscreve o número na presença do paciente (só a caixa não oficial; o servidor decide e
  // confere tudo). Nada visível muda. Freio daqui: uma vez por conversa a cada 10 min, e silêncio quando o servidor diz «desligado»/recusa (5 min) ou erra (1 min).
  function inscrever(){
    var id = idDaUrl(), conta = contaDaUrl(); if (!id || !conta || !/\/app\/accounts\//.test(location.pathname)) return;
    var k = conta + '/' + id, agora = Date.now();
    if (document.visibilityState !== 'visible' || agora < calarInscreverAte || (inscritas[k] && agora - inscritas[k] < INSCREVER_MS)) return;
    var s = sessao(); if (!s) return;
    var ks = Object.keys(inscritas); if (ks.length > TETO_INSCRICOES) delete inscritas[ks[0]];
    inscritas[k] = agora; // marca já: nem erro faz pedir de novo antes do prazo (o recuo abaixo vale para a tela toda)
    var init = { method: 'POST', headers: { 'X-CW-Token': s.token, 'X-CW-Client': s.client, 'X-CW-Uid': s.uid } };
    if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) init.signal = AbortSignal.timeout(15000);
    fetch(AGENTE + '/api/public/wa/presenca/inscrever?conta=' + conta + '&conversa=' + id, init)
      .then(function(r){
        if (r.status === 404 || r.status === 401 || r.status === 403) { calarInscreverAte = Date.now() + DESLIGADO_MS; return null; }
        if (!r.ok) { calarInscreverAte = Date.now() + RECUO_MS; return null; }
        return r.json();
      })
      // o servidor responde 200 também quando NÃO inscreveu (falha, teto por minuto, sem chave): a conversa tenta de novo em 1 min, não em 10
      .then(function(j){ if (j && (j.estado === 'falha' || j.estado === 'limite' || j.estado === 'sem-chave')) inscritas[k] = Date.now() - INSCREVER_MS + 60000; })
      .catch(function(){ calarInscreverAte = Date.now() + RECUO_REDE_MS; });
  }

  function passar(){
    if (!ligado()) { limpar(); return; }
    inscrever();
    garantirEstilo();
    var vale = mapaVale();
    passarLista(vale);
    passarTopo(vale);
  }

  function pedir(){
    if (pedindo || !ligado() || document.visibilityState !== 'visible' || Date.now() < calarAte) return;
    var s = sessao(), conta = contaDaUrl(); if (!s || !conta) return;
    pedindo = true;
    var teto = setTimeout(function(){ pedindo = false; }, 12000);
    var meu = ++seq, init = { headers: { 'X-CW-Token': s.token, 'X-CW-Client': s.client, 'X-CW-Uid': s.uid } };
    if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) init.signal = AbortSignal.timeout(12000);
    fetch(AGENTE + '/api/public/wa/presenca?conta=' + conta, init)
      .then(function(r){
        // desligado: 5 min sem pedir; login vencido, conta errada, excesso ou servidor ruim: recua (nunca insiste a cada 4 s: cada pedido recusado gasta a conferência do login do CRM inteiro)
        if (r.status === 404 || r.status === 401 || r.status === 403) { calarAte = Date.now() + DESLIGADO_MS; return null; }
        if (!r.ok) { calarAte = Date.now() + RECUO_MS; return null; }
        return r.json();
      })
      .then(function(j){ if (j && j.conversas && typeof j.conversas === 'object' && meu > aplicada) { aplicada = meu; ultima = { conta: conta, em: Date.now(), mapa: j.conversas }; try { passar(); } catch (e) {} } })
      .catch(function(){ calarAte = Date.now() + RECUO_REDE_MS; }) // erro de rede ou resposta torta: recua um pouco (nunca insiste a cada 4 s; a queda curta de wi-fi não apaga o indicador por um minuto)
      .then(function(){ clearTimeout(teto); pedindo = false; });
  }

  setInterval(pedir, PEDIR_MS);
  setInterval(function(){ try { passar(); } catch (e) {} }, PASSAR_MS);
})();`;

/** Só para o teste ler o script sem passar pela chave. */
export function _presencaWaJsSemChave(origem: string, contas: readonly number[] = [1]): string {
  return PRESENCA_JS.split('__AGENTE__').join(origem).split('__CONTAS__').join(JSON.stringify(contas.filter((c) => Number.isInteger(c) && c > 0)));
}

/** O bloco do `menu.js`, ou '' (vazio = o `menu.js` não muda um byte) sem nenhuma conta em `CHATWOOT_WA_PRESENCA_CONTAS`. `origem` já vem em JSON (como nos outros blocos). */
export function presencaWaJs(origem: string, env: NodeJS.ProcessEnv = process.env): string {
  const contas = contasDaPresencaWa(env);
  return contas.length ? _presencaWaJsSemChave(origem, contas) : '';
}
