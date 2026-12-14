/**
 * UM CARTÃO POR PESSOA — a TELA (passos 2 e 3, 14/12/2026; texto e visual aprovados pela Suzanne na prévia ao vivo, versão 3).
 *
 * O cartão em si (etapa e campos iguais nas duas conversas da pessoa) é feito pela automação `chatwoot-cartao-unico` (#782). Aqui é SÓ a aparência, e só LÊ: nada é gravado no Chatwoot.
 *  - LISTA: uma linha só por pessoa que fala pelos dois números: fica a da conversa mais recente, com o selo «🔗 Também fala pelo <outro número>» numa linha própria embaixo do nome.
 *    A outra linha só é escondida (display:none) se a mais recente TAMBÉM está na tela, se as duas estão abertas e se a linha casa com UMA conversa só (nome + final do número + prévia). Na dúvida, mostra as duas.
 *  - CONVERSA: mostra SÓ as mensagens do número atual (as do Chatwoot, sem mistura, com a rolagem de sempre). Logo abaixo do topo, um botão em pílula branca com texto azul:
 *    «📢 Ver N mensagens pelo Anúncios · 0153». Clicou: abre um bloco recolhível «Mensagens pelo <número>» com as mensagens PÚBLICAS da outra conversa (entrada à esquerda, saída à direita, data e hora);
 *    o botão vira «Esconder as mensagens do <número>». Nota privada NUNCA entra (nem é lida para a tela). Anexo: «📎 anexo — abrir na conversa do <número>» (link para a outra conversa).
 *  - TELA DE CONVERSAS DO CONTATO (rota /contacts/<id>…): esconde SÓ as linhas das conversas RESOLVIDAS (nunca as abertas), e só as que casam com uma conversa resolvida só.
 *  - Todo texto da outra conversa entra por `textContent` (nunca innerHTML).
 *
 * Chave: o bloco SÓ entra no `menu.js` com `CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS` (ids de conta, separados por vírgula; vazio = nada muda, nem um byte), só na aparência «WhatsApp Web» (`html[data-dd-wap]`),
 * e a lista de contas vai dentro do script. LIGUE DEPOIS da automação `chatwoot-cartao-unico` (senão a linha que sobra e a que some teriam cartões diferentes). Bloco INDEPENDENTE (`;try{ … }catch(e){}`).
 */

/** As contas do Chatwoot com a tela ligada (`CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS`): ids inteiros positivos, únicos; lixo é ignorado. Vazio/ausente (padrão) = desligada em todas. */
export function contasDoCartaoUnicoVisual(env: NodeJS.ProcessEnv = process.env): number[] {
  return [...new Set(String(env.CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS ?? '').split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0))];
}

/**
 * A lógica PURA (sem DOM), testável: devolve um objeto de funções. Sem crases nem «${» aqui dentro (String.raw).
 * `caixas`: { [inbox_id]: { icone, nome, quatro, texto, semIcone } } vindo de `rotuloDaCaixa`.
 */
export const LOGICA_CARTAO_UNICO_VISUAL_JS = String.raw`
  function ultimos4(nome){ var m = /(\d{4})(?!.*\d)/.exec(String(nome == null ? '' : nome)); return m ? m[1] : ''; }
  // o rótulo é o que a aparência já mostra no «Enviar por»: canal API = «Não oficial · 5883»; WhatsApp oficial de anúncios = «📢 Anúncios · 0153»
  function rotuloDaCaixa(inbox){
    var nome = String((inbox && inbox.name) || ''), tipo = String((inbox && inbox.channel_type) || ''), q = ultimos4(nome), icone = '📱', rot;
    if (tipo === 'Channel::Api') rot = 'Não oficial';
    else if (tipo === 'Channel::Whatsapp' && /an[uú]ncio/i.test(nome)) { icone = '📢'; rot = 'Anúncios'; }
    else if (tipo === 'Channel::Whatsapp') rot = 'Oficial';
    else rot = nome.replace(/\s+/g, ' ').trim() || 'WhatsApp';
    var semIcone = rot + (q ? ' · ' + q : '');
    return { icone: icone, nome: rot, quatro: q, semIcone: semIcone, texto: icone + ' ' + semIcone };
  }
  function ehGrupo(c){
    var s = (c && c.meta && c.meta.sender) || {}, ad = (c && c.additional_attributes) || {};
    return /@g\.us$/i.test(String(s.identifier || '')) || String(ad.type || '').toLowerCase() === 'group' || ad.group === true;
  }
  function aberta(c){ return !!c && c.status !== 'resolved' && !ehGrupo(c); }
  function atividade(c){ return Number(c && c.last_activity_at) || 0; }
  // as conversas ABERTAS da pessoa, a mais recente de cada caixa, da mais recente para a mais antiga; menos de 2 caixas = [] (não há o que unir)
  function grupoDaPessoa(convs){
    var porCaixa = {}, i, c, k, lista = [];
    for (i = 0; i < (convs || []).length; i++) {
      c = convs[i]; if (!aberta(c)) continue;
      k = String(c.inbox_id); if (!porCaixa[k] || atividade(c) > atividade(porCaixa[k])) porCaixa[k] = c;
    }
    for (k in porCaixa) if (Object.prototype.hasOwnProperty.call(porCaixa, k)) lista.push(porCaixa[k]);
    lista.sort(function(a, b){ return atividade(b) - atividade(a) || Number(b.id) - Number(a.id); });
    return lista.length >= 2 ? lista : [];
  }
  // os grupos de pessoas (contato) dentro das conversas que a tela tem: só pessoa com conversa ABERTA em 2 ou mais caixas
  function gruposDaLista(convs){
    var porPessoa = {}, i, c, id, saida = [], k;
    for (i = 0; i < (convs || []).length; i++) {
      c = convs[i]; id = c && c.meta && c.meta.sender && c.meta.sender.id; if (!id) continue;
      (porPessoa[id] = porPessoa[id] || []).push(c);
    }
    for (k in porPessoa) if (Object.prototype.hasOwnProperty.call(porPessoa, k)) { var g = grupoDaPessoa(porPessoa[k]); if (g.length) saida.push(g); }
    return saida;
  }
  function limpar(t){ return String(t == null ? '' : t).replace(/\s+/g, ' ').trim().toLowerCase(); }
  var PREVIA_MIN = 7; // prévia curta («oi», «ok», «imagem») não identifica conversa nenhuma
  function previa(c){ var m = c && c.last_non_activity_message; return limpar(m && m.content).slice(0, 24); }
  // A LINHA da lista não tem o id da conversa. Ela só casa com UMA conversa se: o NOME no elemento do nome é EXATAMENTE o da pessoa, o final do número da caixa está na linha e a
  // PRÉVIA da última mensagem (obrigatória, com pelo menos PREVIA_MIN letras) está na linha. linha = { nome: texto do elemento do nome, texto: texto da linha inteira }.
  function casa(linha, c, caixas){
    var cx = caixas && caixas[c && c.inbox_id], nome = c && c.meta && c.meta.sender && c.meta.sender.name, p = previa(c), t = limpar(linha && linha.texto), n = limpar(linha && linha.nome);
    return !!cx && !!cx.quatro && p.length >= PREVIA_MIN && !!n && n === limpar(nome) && t.indexOf(cx.quatro) >= 0 && t.indexOf(p) >= 0;
  }
  // Devolve a conversa de \`candidatas\` que a linha mostra, ou null. NENHUMA outra conversa da loja inteira (\`todas\`, de qualquer pessoa) pode casar com a mesma linha; na dúvida, null (a linha fica).
  function casarLinha(linha, candidatas, caixas, todas){
    var pool = [], vistas = {}, i, c, achadas = [];
    var lista = (todas || []).concat(candidatas || []);
    for (i = 0; i < lista.length; i++) { c = lista[i]; if (!c || vistas[c.id]) continue; vistas[c.id] = 1; pool.push(c); }
    for (i = 0; i < pool.length; i++) if (casa(linha, pool[i], caixas)) achadas.push(pool[i]);
    if (achadas.length !== 1) return null;
    // outra conversa da MESMA pessoa na MESMA caixa sem prévia que sirva (só anexo, «oi»…): a linha pode ser dela, não dá para excluir — na dúvida, nada
    var m = achadas[0], nomeM = limpar(m.meta && m.meta.sender && m.meta.sender.name);
    for (i = 0; i < pool.length; i++) {
      c = pool[i];
      if (c.id !== m.id && c.inbox_id === m.inbox_id && limpar(c.meta && c.meta.sender && c.meta.sender.name) === nomeM && previa(c).length < PREVIA_MIN) return null;
    }
    return (candidatas || []).some(function(x){ return x.id === achadas[0].id; }) ? achadas[0] : null;
  }
  // quantas PESSOAS (contatos) diferentes da lista têm este nome (exato) nesta caixa: mais de uma = a linha pode ser de OUTRA pessoa com o mesmo nome (nunca esconde)
  function nomeRepetidoNaCaixa(convs, nome, caixa){
    var ids = {}, n = 0, i, c, id, alvo = limpar(nome);
    for (i = 0; i < (convs || []).length; i++) {
      c = convs[i]; id = c && c.meta && c.meta.sender && c.meta.sender.id;
      if (c && c.inbox_id === caixa && id && limpar(c.meta.sender.name) === alvo && !ids[id]) { ids[id] = 1; n++; }
    }
    return n;
  }
  // linhasPresentes: { [id da conversa]: true } das linhas que a tela mostra agora. Só esconde a mais antiga se a MAIS RECENTE também está lá, e NUNCA uma conversa com mensagem
  // não lida (unread_count > 0): quem tem recado esperando fica à vista.
  function decidirLista(grupo, linhasPresentes){
    if (!grupo || grupo.length < 2) return null;
    var dona = grupo[0];
    if (!linhasPresentes[dona.id]) return null;
    var esconder = [], i;
    for (i = 1; i < grupo.length; i++) if (linhasPresentes[grupo[i].id] && !(Number(grupo[i].unread_count) > 0)) esconder.push(grupo[i].id);
    return { mostrar: dona.id, esconder: esconder, outra: grupo[1] };
  }
  function mensagensPublicas(payload){
    var l = [], i, m, anexo, cit;
    for (i = 0; i < (payload || []).length; i++) {
      m = payload[i];
      if (!m || m.private === true || (m.message_type !== 0 && m.message_type !== 1)) continue;
      anexo = Array.isArray(m.attachments) && m.attachments.length > 0;
      cit = !!(m.content_attributes && m.content_attributes.in_reply_to);
      if (!anexo && !String(m.content == null ? '' : m.content).trim()) continue;
      l.push({ id: m.id, entrada: m.message_type === 0, texto: String(m.content == null ? '' : m.content), anexo: anexo, citada: cit, quando: Number(m.created_at) || 0 });
    }
    l.sort(function(a, b){ return a.quando - b.quando || Number(a.id) - Number(b.id); });
    return l;
  }
  function dataHora(ts){
    var d = new Date(Number(ts) * 1000); if (isNaN(d.getTime())) return '';
    var p = function(n){ return (n < 10 ? '0' : '') + n; };
    return p(d.getDate()) + '/' + p(d.getMonth() + 1) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function textoVer(n, rot){ return rot.icone + ' Ver ' + n + (n === 1 ? ' mensagem' : ' mensagens') + ' pelo ' + rot.semIcone; }
  function textoEsconder(rot){ return 'Esconder as mensagens do ' + rot.semIcone; }
  function tituloDoBloco(rot){ return 'Mensagens pelo ' + rot.texto; }
  function textoSelo(rot){ return '🔗 Também fala pelo ' + rot.semIcone; }
  function textoAnexo(rot){ return '📎 anexo — abrir na conversa do ' + rot.semIcone; }
  // tela de conversas do contato: SÓ as resolvidas (que casam com UMA conversa resolvida) saem; aberta nunca
  // tela do contato: SÓ as resolvidas saem, nunca as abertas; prévia vazia ou curta = não decide (a linha fica). todas = as conversas da loja (a linha não pode casar com outra além da resolvida)
  function resolvidasAEsconder(linhas, convsDoContato, caixas, todas){
    var saida = [], i, c;
    for (i = 0; i < linhas.length; i++) {
      c = casarLinha(linhas[i], convsDoContato, caixas, todas);
      // só a RESOLVIDA e SEM mensagem não lida: o paciente que escreveu e ainda não foi visto nunca some (e sem o número de não lidas explícito, não se decide)
      if (c && c.status === 'resolved' && Number(c.unread_count) === 0) saida.push(linhas[i].chave);
    }
    return saida;
  }
  return { ultimos4: ultimos4, rotuloDaCaixa: rotuloDaCaixa, grupoDaPessoa: grupoDaPessoa, gruposDaLista: gruposDaLista, casarLinha: casarLinha, decidirLista: decidirLista,
    mensagensPublicas: mensagensPublicas, dataHora: dataHora, textoVer: textoVer, textoEsconder: textoEsconder, tituloDoBloco: tituloDoBloco, textoSelo: textoSelo, textoAnexo: textoAnexo,
    resolvidasAEsconder: resolvidasAEsconder, nomeRepetidoNaCaixa: nomeRepetidoNaCaixa };
`;

// String.raw: o que está aqui é o JavaScript que o navegador recebe. Sem crases nem «${» aqui dentro.
const VISUAL_JS = String.raw`(function(){
  if (window.top !== window || window.__cartaoUnicoVisualDD) return; window.__cartaoUnicoVisualDD = 1;
  var CONTAS = __CONTAS__, MARCA = 'data-dd-cu', ESTILO = 'data-dd-cu-estilo';
  var L = (function(){ __LOGICA__ })();
  var cacheContato = {}, cacheMsgs = {}, aberto = {}, ocupado = false, ultimaSelecionada = null;

  function sessao(){
    var m = document.cookie.match(/(?:^|; )cw_d_session_info=([^;]*)/); if (!m) return null;
    try { var j = JSON.parse(decodeURIComponent(m[1])); return j['access-token'] && j.client && j.uid ? { 'access-token': j['access-token'], client: j.client, uid: j.uid } : null; } catch (e) { return null; }
  }
  function contaDaUrl(){ var m = location.pathname.match(/\/accounts\/(\d+)/); return m ? m[1] : null; }
  function ligado(){ var c = contaDaUrl(); return document.documentElement.hasAttribute('data-dd-wap') && c !== null && CONTAS.indexOf(Number(c)) >= 0; }
  function api(caminho){
    var s = sessao(), c = contaDaUrl(); if (!s || !c) return Promise.reject(new Error('sem sessão'));
    return fetch('/api/v1/accounts/' + c + '/' + caminho, { headers: s }).then(function(r){ if (!r.ok) throw new Error('http ' + r.status); return r.json(); });
  }
  function loja(){
    try { var app = document.getElementById('app'), vue = app && app.__vue_app__; return vue && vue.config && vue.config.globalProperties && vue.config.globalProperties.$store; } catch (e) { return null; }
  }
  function caixasDaLoja(st){
    var mapa = {}, l = [];
    try { l = st.getters['inboxes/getInboxes'] || []; } catch (e) {}
    for (var i = 0; i < l.length; i++) mapa[l[i].id] = L.rotuloDaCaixa(l[i]);
    return mapa;
  }

  function css(){
    var P = 'html[data-dd-wap] ';
    return P + '.dd-cu-selo{display:block;width:max-content;max-width:100%;margin:3px 8px 0;padding:1px 8px;border-radius:999px;background:#fff4d6;color:#7a5200;font-size:11px;font-weight:600;line-height:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
      + P + 'li.dd-cu-bloco{list-style:none;margin:10px auto 6px;max-width:640px;width:calc(100% - 32px)}'
      + P + '.dd-cu-bloco > button{display:block;margin:0 auto;padding:6px 16px;border:0;border-radius:999px;background:#fff;color:#1557c0;font-size:13px;font-weight:600;box-shadow:0 1px .5px rgba(11,20,26,.13);cursor:pointer}'
      + P + '.dd-cu-bloco .dd-cu-cx{display:none;margin-top:8px;padding:10px 12px;border-radius:12px;background:rgba(255,255,255,.55)}'
      + P + '.dd-cu-bloco.dd-cu-aberto .dd-cu-cx{display:block}'
      + P + '.dd-cu-bloco .dd-cu-tit{font-size:12px;font-weight:600;color:#54656f;text-align:center;margin-bottom:8px}'
      + P + '.dd-cu-bloco .dd-cu-m{display:flex;margin-bottom:6px}'
      + P + '.dd-cu-bloco .dd-cu-m.dd-cu-saida{justify-content:flex-end}'
      + P + '.dd-cu-bloco .dd-cu-m > div{max-width:75%;padding:5px 9px 3px;border-radius:8px;font-size:14px;line-height:19px;white-space:pre-wrap;overflow-wrap:anywhere;box-shadow:0 1px .5px rgba(11,20,26,.13)}'
      + P + '.dd-cu-bloco .dd-cu-m.dd-cu-entrada > div{background:#fff;color:#111b21}'
      + P + '.dd-cu-bloco .dd-cu-m.dd-cu-saida > div{background:#d9fdd3;color:#111b21}'
      + P + '.dd-cu-bloco small{display:block;text-align:right;font-size:11px;color:#667781}'
      + P + '.dd-cu-bloco a.dd-cu-anexo{display:block;margin-top:2px;color:#1557c0;font-size:13px;font-weight:600;text-decoration:none}'
      + 'html[data-dd-wap][data-wap-escuro] .dd-cu-bloco > button{background:#202c33;color:#7db4ff}'
      + 'html[data-dd-wap][data-wap-escuro] .dd-cu-bloco .dd-cu-cx{background:rgba(32,44,51,.7)}'
      + 'html[data-dd-wap][data-wap-escuro] .dd-cu-bloco .dd-cu-tit{color:#8696a0}'
      + 'html[data-dd-wap][data-wap-escuro] .dd-cu-bloco .dd-cu-m.dd-cu-entrada > div{background:#202c33;color:#e9edef}'
      + 'html[data-dd-wap][data-wap-escuro] .dd-cu-bloco .dd-cu-m.dd-cu-saida > div{background:#005c4b;color:#e9edef}'
      + 'html[data-dd-wap][data-wap-escuro] .dd-cu-bloco small{color:#8696a0}'
      + 'html[data-dd-wap][data-wap-escuro] .dd-cu-selo{background:#4a3b12;color:#f3d27a}';
  }
  function garantirEstilo(){
    if (document.querySelector('style[' + ESTILO + ']')) return;
    var st = document.createElement('style'); st.setAttribute(ESTILO, '1'); st.textContent = css();
    (document.head || document.documentElement).appendChild(st);
  }
  function el(tag, classe, texto){ var e = document.createElement(tag); if (classe) e.className = classe; if (texto != null) e.textContent = texto; return e; }

  // ── conversas do contato (API) e mensagens públicas da outra conversa (API, até 5 páginas) ──
  function conversasDoContato(cid, idadeMax){
    var c = cacheContato[cid], agora = Date.now();
    if (c && agora - c.em < (idadeMax == null ? 60000 : idadeMax)) return c.p;
    var p = api('contacts/' + cid + '/conversations').then(function(r){ return Array.isArray(r && r.payload) ? r.payload : []; });
    cacheContato[cid] = { em: agora, p: p };
    p.catch(function(){ delete cacheContato[cid]; });
    return p;
  }
  function mensagensDaOutra(id){
    var c = cacheMsgs[id], agora = Date.now();
    if (c && agora - c.em < 60000) return c.p;
    var todas = [];
    function pagina(antes, n){
      return api('conversations/' + id + '/messages' + (antes ? '?before=' + antes : '')).then(function(r){
        var l = Array.isArray(r && r.payload) ? r.payload : []; for (var i = 0; i < l.length; i++) todas.push(l[i]);
        var menor = Infinity; for (var j = 0; j < l.length; j++) if (Number(l[j].id) < menor) menor = Number(l[j].id);
        if (l.length >= 20 && n < 5 && isFinite(menor)) return pagina(menor, n + 1);
        return todas;
      });
    }
    var p = pagina(null, 1).then(function(l){ return L.mensagensPublicas(l); });
    cacheMsgs[id] = { em: agora, p: p };
    p.catch(function(){ delete cacheMsgs[id]; });
    return p;
  }

  // ── CONVERSA: o botão «Ver N mensagens pelo <número>» e o bloco recolhível ──
  function montarBloco(conta, outra, rot, msgs){
    var li = el('li', 'dd-cu-bloco'); li.setAttribute(MARCA, String(outra.id));
    var bt = el('button', '', L.textoVer(msgs.length, rot)); bt.type = 'button';
    var cx = el('div', 'dd-cu-cx'); cx.appendChild(el('div', 'dd-cu-tit', L.tituloDoBloco(rot)));
    for (var i = 0; i < msgs.length; i++) {
      var m = msgs[i], linha = el('div', 'dd-cu-m ' + (m.entrada ? 'dd-cu-entrada' : 'dd-cu-saida')), bal = el('div');
      if (m.texto.trim()) bal.appendChild(document.createTextNode(m.texto));
      if (m.anexo) { var a = el('a', 'dd-cu-anexo', L.textoAnexo(rot)); a.href = '/app/accounts/' + conta + '/conversations/' + outra.id; bal.appendChild(a); }
      bal.appendChild(el('small', '', L.dataHora(m.quando)));
      linha.appendChild(bal); cx.appendChild(linha);
    }
    li.appendChild(bt); li.appendChild(cx);
    function pintar(){ var ab = li.classList.contains('dd-cu-aberto'); bt.textContent = ab ? L.textoEsconder(rot) : L.textoVer(msgs.length, rot); aberto[outra.id] = ab; }
    bt.addEventListener('click', function(){ li.classList.toggle('dd-cu-aberto'); pintar(); });
    if (aberto[outra.id]) li.classList.add('dd-cu-aberto');
    pintar();
    return li;
  }
  function cuidarDaConversa(st, caixas){
    var sel = st.getters.getSelectedChat, p = document.querySelector('.conversation-panel');
    if (sel && ultimaSelecionada !== sel.id) { ultimaSelecionada = sel.id; if (p) { var velhos = p.querySelectorAll('li[' + MARCA + ']'); for (var i = 0; i < velhos.length; i++) velhos[i].remove(); } }
    if (!sel || !sel.meta || !sel.meta.sender || !p) return Promise.resolve();
    var conta = contaDaUrl();
    return conversasDoContato(sel.meta.sender.id).then(function(convs){
      var g = L.grupoDaPessoa(convs), outra = null, k;
      if (!g.some(function(c){ return c.id === sel.id; })) return;
      for (k = 0; k < g.length; k++) if (g[k].id !== sel.id) { outra = g[k]; break; }
      var rot = outra && caixas[outra.inbox_id]; if (!outra || !rot) return;
      if (p.querySelector('li[' + MARCA + '="' + outra.id + '"]')) return;
      return mensagensDaOutra(outra.id).then(function(msgs){
        if (!msgs.length || p.querySelector('li[' + MARCA + ']')) return;
        var alvo = document.querySelector('.conversation-panel'); if (!alvo || (st.getters.getSelectedChat || {}).id !== sel.id) return;
        var li = montarBloco(conta, outra, rot, msgs), ant = alvo.querySelector('li.list-none') || alvo.firstElementChild;
        if (ant && ant.after) ant.after(li); else alvo.insertBefore(li, alvo.firstChild);
      });
    });
  }

  // ── LISTA: uma linha por pessoa + selo; tela do contato: só as resolvidas saem ──
  function linhasDaTela(){
    var rs = document.querySelectorAll('.conversations-list .conversation'), l = [];
    for (var i = 0; i < rs.length; i++) { var nm = rs[i].querySelector('.conversation--user'); l.push({ no: rs[i], texto: String(rs[i].innerText || rs[i].textContent || ''), nome: nm ? String(nm.textContent || '') : '' }); }
    return l;
  }
  // só desfaz o que ESTE bloco escondeu (a marca no próprio nó); a linha da conversa aberta na tela nunca é escondida
  function esconder(no){ if (no.classList.contains('active')) return; no.setAttribute(MARCA + '-oculta', '1'); no.style.setProperty('display', 'none', 'important'); }
  function restaurar(no){ if (no.hasAttribute(MARCA + '-oculta')) { no.removeAttribute(MARCA + '-oculta'); no.style.removeProperty('display'); } }
  function convsDaLoja(st){ try { return st.getters.getAllConversations || []; } catch (e) { return []; } }
  function cuidarDaLista(st, caixas){
    var convs = [];
    try { convs = st.getters.getAllConversations || []; } catch (e) {}
    var linhas = linhasDaTela(), grupos = L.gruposDaLista(convs), i, j, k;
    for (i = 0; i < linhas.length; i++) { restaurar(linhas[i].no); var s = linhas[i].no.querySelector('.dd-cu-selo'); if (s) s.remove(); }
    for (i = 0; i < grupos.length; i++) {
      var g = grupos[i], achada = {}, linhaDe = {};
      for (j = 0; j < g.length; j++) {
        var c = g[j];
        if (L.nomeRepetidoNaCaixa(convs, c.meta.sender.name, c.inbox_id) > 1) { achada = null; break; }
      }
      if (!achada) continue;
      for (k = 0; k < linhas.length; k++) {
        var cz = L.casarLinha(linhas[k], g, caixas, convs);
        if (cz) { achada[cz.id] = true; linhaDe[cz.id] = linhas[k]; }
      }
      var d = L.decidirLista(g, achada); if (!d) continue;
      var rot = caixas[d.outra.inbox_id];
      for (j = 0; j < d.esconder.length; j++) esconder(linhaDe[d.esconder[j]].no);
      if (rot && d.esconder.length) {
        var no = linhaDe[d.mostrar].no, nome = no.querySelector('.conversation--user'), pai = nome && nome.parentElement;
        if (pai) { var selo = el('div', 'dd-cu-selo', L.textoSelo(rot)); selo.setAttribute(MARCA, 'selo'); if (nome.after) nome.after(selo); else pai.appendChild(selo); }
      }
    }
  }
  function cuidarDoContato(caixas, todasDaLoja){
    var m = location.pathname.match(/\/contacts?\/(\d+)/); if (!m) return Promise.resolve();
    return conversasDoContato(m[1], 5000).then(function(convs){ // aqui só vale leitura de poucos segundos: quem esconde linha precisa do estado de agora
      var linhas = linhasDaTela(), itens = [], i;
      for (i = 0; i < linhas.length; i++) itens.push({ chave: i, texto: linhas[i].texto, nome: linhas[i].nome });
      var sai = L.resolvidasAEsconder(itens, convs, caixas, todasDaLoja);
      for (i = 0; i < sai.length; i++) esconder(linhas[sai[i]].no);
    });
  }

  function passada(){
    if (ocupado || !ligado() || document.visibilityState !== 'visible') return;
    var st = loja(); if (!st) return;
    ocupado = true; garantirEstilo();
    var caixas = caixasDaLoja(st);
    try { cuidarDaLista(st, caixas); } catch (e) {}
    Promise.resolve().then(function(){ return cuidarDaConversa(st, caixas); }).then(function(){ return cuidarDoContato(caixas, convsDaLoja(st)); }).catch(function(){}).then(function(){ ocupado = false; });
  }
  setInterval(passada, 1500);
  passada();
})();`;

/** O JavaScript da tela, pronto para ir no `menu.js`; VAZIO sem `CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS` (o menu.js então não muda um byte). */
export function cartaoUnicoVisualJs(env: NodeJS.ProcessEnv = process.env): string {
  const contas = contasDoCartaoUnicoVisual(env);
  if (contas.length === 0) return '';
  return _cartaoUnicoVisualJsSemChave(contas);
}

/** Só para a prévia e os testes: o script sem olhar a chave (as contas entram por parâmetro). */
export function _cartaoUnicoVisualJsSemChave(contas: readonly number[] = [1]): string {
  return VISUAL_JS.split('__CONTAS__').join(JSON.stringify(contas)).split('__LOGICA__').join(LOGICA_CARTAO_UNICO_VISUAL_JS);
}
