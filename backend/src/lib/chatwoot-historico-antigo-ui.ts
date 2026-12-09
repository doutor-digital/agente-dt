/**
 * A TELA do histórico antigo (08/12/2026, aprovada pelo João na prévia «tela limpa»): dentro da conversa do CRM, ACIMA das mensagens nativas, um aviso pequeno e amarelo
 * («🕘 Mensagens de antes do Atende, do WhatsApp da clínica»), as pílulas de data «dd/mm/aaaa» e os balões no mesmo jeito dos nativos (paciente à esquerda, equipe e Sofia à direita,
 * o «rabinho» só no 1º de uma sequência, hora no canto). Nada no cabeçalho, nenhum botão, nenhum cartão. Emenda direto na 1ª pílula nativa («Ontem»…).
 *
 * Os dados vêm de `GET /api/public/historico/conversa` (controllers/historico-antigo.controller.ts), com o login do Chatwoot de quem abriu a conversa (o MESMO esquema do botão
 * «Pausar a Sofia»: cookie `cw_d_session_info` → X-CW-Token/Client/Uid, só para este servidor). 401/403/404/502: a tela fica como é hoje, sem aviso e sem recarregar em laço (tenta de novo em 2 min).
 *
 * Cuidados (cada um tem teste):
 *  - SÓ LÊ: nada é gravado no Chatwoot; o texto do paciente entra por `textContent` (nunca innerHTML);
 *  - o bloco entra UMA vez, depois do «carregar anteriores» e ANTES da 1ª mensagem nativa (`.message-bubble-container`), e só quando a 1ª mensagem da conversa já está na tela
 *    (o Chatwoot carrega as antigas aos poucos: o histórico nunca fica acima de mensagens ainda não carregadas);
 *  - a lista NÃO pula: se a conversa estava rolada no fim (como abre), continua no fim; se não, o que a pessoa lia fica onde estava;
 *  - o Vue re-renderiza: a cada passada (no máximo uma a cada 400 ms) o bloco é reposto se sumiu e tirado ao trocar de conversa; um cache por conversa evita pedir de novo (30 min);
 *  - as duas aparências («Atual» e «WhatsApp Web», claro e escuro): as cores vêm das variáveis de cada uma, com um padrão para o Chatwoot puro.
 * Chave: DESLIGADO por padrão (a tabela nasce vazia: ligado, cada conversa aberta gastaria 1 leitura à toa); só `CHATWOOT_HISTORICO_ANTIGO=1` põe o bloco no `menu.js` (e a rota responde 404 sem ela). Bloco INDEPENDENTE (`;try{ … }catch(e){}`).
 */

export const historicoAntigoJsLigado = (env: NodeJS.ProcessEnv = process.env): boolean => String(env.CHATWOOT_HISTORICO_ANTIGO ?? '').trim() === '1';

// String.raw: o que está aqui é o JavaScript que o navegador recebe. Sem crases nem «${» aqui dentro.
const HISTORICO_JS = String.raw`(function(){
  if (window.top !== window || window.__historicoAntigoDD) return; window.__historicoAntigoDD = 1;
  var AGENTE = __AGENTE__, MARCA = 'data-dd-hist', ESTILO = 'data-dd-hist-estilo';
  var VALE_MS = 30 * 60000, RETRY_MS = 120000;
  var guarda = {}; // 'conta/conversa' -> { estado: 'lendo' | 'pronto' | 'erro', j, em, retry }
  var espera = null, chaveDoBloco = null;

  function sessao(){
    var m = document.cookie.match(/(?:^|; )cw_d_session_info=([^;]*)/); if (!m) return null;
    try { var j = JSON.parse(decodeURIComponent(m[1])); return j['access-token'] && j.client && j.uid ? { token: j['access-token'], client: j.client, uid: j.uid } : null; } catch (e) { return null; }
  }
  function contaDaUrl(){ var m = location.pathname.match(/\/accounts\/(\d+)/); return m ? m[1] : null; }
  function conversaDaUrl(){ var m = location.pathname.match(/\/conversations\/(\d+)/); return m ? Number(m[1]) : null; }
  function dois(n){ return (n < 10 ? '0' : '') + n; }
  function diaDe(d){ return dois(d.getDate()) + '/' + dois(d.getMonth() + 1) + '/' + d.getFullYear(); }
  function horaDe(d){ return dois(d.getHours()) + ':' + dois(d.getMinutes()); }

  function css(){
    var B = '[' + MARCA + ']';
    return B + '{display:flex;flex-direction:column;padding:0 4px 10px;box-sizing:border-box;--h-in:rgb(var(--slate-4,232 232 236));--h-out:rgb(var(--solid-blue,218 236 255));--h-txt:rgb(var(--slate-12,28 32 36));--h-sub:rgb(var(--slate-11,96 100 108));--h-pilula:rgba(255,255,255,.9);--h-pilula-txt:#54656f;--h-aviso:#ffeecd;--h-aviso-txt:#54656f;--h-sombra:0 1px .5px rgba(11,20,26,.13);--h-fonte:inherit}'
      + 'html[data-dd-wa] ' + B + '{--h-in:var(--dd-wa-in,#fff);--h-out:var(--dd-wa-out,#d9fdd3);--h-txt:var(--dd-wa-texto,#0a0a0a);--h-sub:var(--dd-wa-texto2,rgba(0,0,0,.6));--h-pilula:var(--dd-wa-pilula,rgba(255,255,255,.9));--h-pilula-txt:var(--dd-wa-texto2,#54656f);--h-fonte:var(--dd-wa-fonte,"Helvetica Neue",Helvetica,Arial,sans-serif)}'
      + 'html[data-dd-wap][data-dd-wa] ' + B + '{--h-in:var(--wa-in,#fff);--h-out:var(--wa-out,#d9fdd3);--h-txt:var(--wa-txt,#111b21);--h-sub:var(--wa-sub,#667781);--h-pilula:#fff;--h-pilula-txt:var(--wa-ic,#54656f)}'
      + 'html[data-dd-wap][data-wap-escuro] ' + B + '{--h-pilula:var(--wa-cinza,#202c33);--h-pilula-txt:var(--wa-sub,#8696a0);--h-aviso:var(--wa-cinza,#202c33);--h-aviso-txt:var(--wa-sub,#8696a0);--h-sombra:none}'
      + 'body.dark ' + B + '{--h-aviso:#3a3320;--h-aviso-txt:#e8d9a6}'
      + B + ' .dd-h-aviso{align-self:center;margin:14px auto 6px;max-width:85%;background:var(--h-aviso);color:var(--h-aviso-txt);font:400 12.5px/19px var(--h-fonte);padding:5px 12px 6px;border-radius:7.5px;text-align:center;box-shadow:var(--h-sombra)}'
      + B + ' .dd-h-dia{align-self:center;margin:12px auto 10px;background:var(--h-pilula);color:var(--h-pilula-txt);font:400 12.5px/21px var(--h-fonte);padding:5px 12px 6px;border-radius:7.5px;box-shadow:var(--h-sombra)}'
      + B + ' .dd-h-linha{display:flex;margin:2px 0 0}'
      + B + ' .dd-h-linha.dd-h-rabo{margin-top:10px}'
      + B + ' .dd-h-linha.dd-h-eles{justify-content:flex-start;padding-right:8%}'
      + B + ' .dd-h-linha.dd-h-nos{justify-content:flex-end;padding-left:8%}'
      + B + ' .dd-h-bal{max-width:min(560px,100%);min-width:0;background:var(--h-in);color:var(--h-txt);border-radius:7.5px;box-shadow:var(--h-sombra);padding:6px 7px 8px 9px;font:400 14px/20px var(--h-fonte);white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word}'
      + B + ' .dd-h-nos .dd-h-bal{background:var(--h-out)}'
      + B + ' .dd-h-eles.dd-h-rabo .dd-h-bal{border-top-left-radius:0}'
      + B + ' .dd-h-nos.dd-h-rabo .dd-h-bal{border-top-right-radius:0}'
      + B + ' .dd-h-vazio{opacity:.75;font-style:italic}'
      + B + ' .dd-h-hora{float:right;margin:8px 0 -6px 12px;font-size:11px;line-height:15px;color:var(--h-sub);white-space:nowrap}';
  }
  function garantirEstilo(){
    if (document.querySelector('style[' + ESTILO + ']')) return;
    var st = document.createElement('style'); st.setAttribute(ESTILO, '1'); st.textContent = css();
    (document.head || document.documentElement).appendChild(st);
  }

  // *negrito* do WhatsApp, sem montar HTML: o texto do paciente entra só por nó de texto
  function texto(el, t){
    String(t).split(/(\*[^*\n]+\*)/).forEach(function(p){
      if (!p) return;
      if (p.length > 2 && p.charAt(0) === '*' && p.charAt(p.length - 1) === '*') { var s = document.createElement('strong'); s.textContent = p.slice(1, -1); el.appendChild(s); }
      else el.appendChild(document.createTextNode(p));
    });
  }
  function bloco(j, chave){
    var raiz = document.createElement('div'); raiz.setAttribute(MARCA, chave);
    var av = document.createElement('div'); av.className = 'dd-h-aviso'; av.textContent = '🕘 Mensagens de antes do Atende, do WhatsApp da clínica'; raiz.appendChild(av);
    var diaAnt = null, ladoAnt = null;
    j.mensagens.forEach(function(m){
      var d = new Date(m.em * 1000); if (isNaN(d.getTime())) return;
      var dia = diaDe(d);
      if (dia !== diaAnt) { var p = document.createElement('div'); p.className = 'dd-h-dia'; p.textContent = dia; raiz.appendChild(p); diaAnt = dia; ladoAnt = null; }
      var lado = m.autor === 'paciente' ? 'eles' : 'nos';
      var rabo = lado !== ladoAnt; ladoAnt = lado;
      var linha = document.createElement('div'); linha.className = 'dd-h-linha dd-h-' + lado + (rabo ? ' dd-h-rabo' : '');
      var bal = document.createElement('div'); bal.className = 'dd-h-bal';
      var rotulo = m.tipo === 'audio' ? '🎤 Áudio' : m.tipo === 'arquivo' ? '📎 Arquivo' : '';
      if (rotulo) { var r = document.createElement('span'); r.className = 'dd-h-vazio'; r.textContent = rotulo; bal.appendChild(r); if (m.texto) bal.appendChild(document.createTextNode('\n')); }
      if (m.texto) texto(bal, m.texto);
      var h = document.createElement('span'); h.className = 'dd-h-hora'; h.textContent = horaDe(d); bal.appendChild(h);
      linha.appendChild(bal); raiz.appendChild(linha);
    });
    return raiz;
  }

  function tirar(){ var b = document.querySelector('[' + MARCA + ']'); if (b) b.remove(); chaveDoBloco = null; }

  function ler(chave, id, conta, s){
    var e = guarda[chave] = { estado: 'lendo', j: null, em: Date.now(), retry: 0 };
    var ks = Object.keys(guarda); if (ks.length > 40) delete guarda[ks[0]];
    fetch(AGENTE + '/api/public/historico/conversa?conversa=' + id + '&conta=' + conta, { headers: { 'X-CW-Token': s.token, 'X-CW-Client': s.client, 'X-CW-Uid': s.uid } })
      .then(function(r){ if (!r.ok) throw new Error('hist ' + r.status); return r.json(); })
      .then(function(j){ e.j = j && Array.isArray(j.mensagens) ? j : { mensagens: [] }; e.estado = 'pronto'; e.em = Date.now(); })
      .catch(function(){ e.estado = 'erro'; e.retry = Date.now() + RETRY_MS; })
      .then(function(){ agendar(); });
  }

  // a lista não pula: rolada no fim (como a conversa abre) continua no fim; senão, o que a pessoa lia fica onde estava
  function inserir(ul, no, antes){
    var noFim = ul.scrollTop + ul.clientHeight >= ul.scrollHeight - 8, h0 = ul.scrollHeight, t0 = ul.scrollTop;
    ul.insertBefore(no, antes);
    ul.scrollTop = noFim ? ul.scrollHeight : t0 + (ul.scrollHeight - h0);
  }

  function passar(){
    espera = null;
    var id = /\/app\/accounts\//.test(location.pathname) ? conversaDaUrl() : null, conta = contaDaUrl(), s = sessao();
    var ul = document.querySelector('ul.conversation-panel');
    if (!id || !conta || !s || !ul) { tirar(); return; }
    var chave = conta + '/' + id;
    if (chaveDoBloco !== null && chaveDoBloco !== chave) tirar(); // outra conversa: o bloco da anterior não vale
    var e = guarda[chave];
    if (e && e.estado === 'pronto' && Date.now() - e.em > VALE_MS) { delete guarda[chave]; e = undefined; }
    if (!e || (e.estado === 'erro' && Date.now() >= e.retry)) { if (document.visibilityState === 'visible') ler(chave, id, conta, s); return; }
    if (e.estado !== 'pronto' || !e.j.mensagens.length) { tirar(); return; }
    // só quando a 1ª mensagem da conversa já está na tela (o Chatwoot carrega as antigas aos poucos)
    var primeira = e.j.primeira ? document.getElementById('message' + e.j.primeira) : null;
    if (e.j.primeira && !(primeira && ul.contains(primeira))) { tirar(); return; }
    var atual = ul.querySelector(':scope > [' + MARCA + ']');
    if (atual && atual.getAttribute(MARCA) === chave) { chaveDoBloco = chave; return; }
    if (atual) atual.remove();
    garantirEstilo();
    var antes = ul.querySelector(':scope > .message-bubble-container');
    inserir(ul, bloco(e.j, chave), antes);
    chaveDoBloco = chave;
  }
  // freio: no máximo uma passada a cada 400 ms, por mais que o Chatwoot mexa na tela (o Vue mexe muito)
  function agendar(){ if (!espera) espera = setTimeout(passar, 400); }
  new MutationObserver(agendar).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('visibilitychange', agendar);
  setInterval(agendar, 30000);
  agendar();
})();`;

/** O JavaScript do histórico antigo, pronto para ir no `menu.js`; vazio sem `CHATWOOT_HISTORICO_ANTIGO=1`. `agente` = a origem do servidor, já em JSON. */
export function historicoAntigoJs(agente: string, env: NodeJS.ProcessEnv = process.env): string {
  if (!historicoAntigoJsLigado(env)) return '';
  return HISTORICO_JS.split('__AGENTE__').join(agente);
}
