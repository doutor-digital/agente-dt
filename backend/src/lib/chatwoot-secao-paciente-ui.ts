/**
 * A TELA da seção «Paciente» (08/12/2026): dentro dos DADOS DO CONTATO do CRM (a gaveta do computador e a tela «Dados do contato» do celular), logo abaixo da foto, do nome e do
 * telefone, um cartão SÓ PARA LER com o que a clínica sabe desse telefone: próximo atendimento, último atendimento, tratamento, sessões e últimos pagamentos do Caixa.
 * Linguagem de recepção (as atendentes são leigas): um título pequeno e o texto embaixo, uma informação por linha, tudo escrito (nenhum ícone sem palavra).
 *
 * Os dados vêm de `GET /api/public/paciente/conversa` (controllers/secao-paciente.controller.ts), com o login do Chatwoot de quem abriu a conversa (o MESMO esquema do botão
 * «Pausar a Sofia»: cookie `cw_d_session_info` → X-CW-Token/Client/Uid, só para este servidor). O servidor já devolve o texto pronto; aqui só se desenha.
 *
 * Cuidados (cada um tem teste):
 *  - SÓ aparece na aparência «WhatsApp Web» (`html[data-dd-wap]`): na aparência «Atual» nada é inserido e nada é pedido ao servidor;
 *  - SÓ LÊ: nada é gravado; todo texto entra por `textContent` (nunca innerHTML);
 *  - o bloco entra UMA vez, antes da «Mídia, links e docs» (ou antes da lista de seções), e é reposto se o Vue o apagar; trocou de conversa, o da anterior sai na hora;
 *  - um cache por conversa (5 min) evita pedir de novo; erro mostra «Não consegui ler agora» com o botão «Tentar de novo» (nunca recarrega sozinho em laço: tenta de novo em 2 min);
 *  - estados: lendo, não é paciente, não deu para conferir (cadastro sem DDD ou sem telefone: a tela NÃO afirma «é» nem «não é» paciente), vários cadastros (só os nomes), indisponível.
 *    «Não deu para conferir» e «indisponível» são tentados de novo em 2 min (não ficam como certeza); estado que a tela não conhece nunca desenha dado nem afirma nada; pedido sem resposta em 20 s vira «Não consegui ler agora» (não fica em «Lendo…» para sempre). Sem telefone (Instagram) e caixa sem clínica: o bloco não aparece.
 * Chave: o bloco SÓ entra no `menu.js` quando `CHATWOOT_SECAO_PACIENTE_CONTAS` tem alguma conta, e a lista de contas vai dentro do script: o `menu.js` é de TODAS as contas, e conta fora da lista nunca pede nem desenha nada
 * (o servidor também recusa a conta que não está na lista). Bloco INDEPENDENTE (`;try{ … }catch(e){}`).
 */

/** As contas do Chatwoot com a seção ligada (`CHATWOOT_SECAO_PACIENTE_CONTAS`): ids inteiros positivos, únicos; lixo é ignorado. Vazio/ausente (padrão) = desligada em todas. A MESMA lista vale para a tela e para a rota. */
export function contasDaSecaoPaciente(env: NodeJS.ProcessEnv = process.env): number[] {
  return [...new Set(String(env.CHATWOOT_SECAO_PACIENTE_CONTAS ?? '').split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0))];
}

/** Só entra no `menu.js` com ao menos uma conta na chave (padrão: vazio = nada muda, nem um byte). */
export function secaoPacienteLigada(env: NodeJS.ProcessEnv = process.env): boolean {
  return contasDaSecaoPaciente(env).length > 0;
}

// String.raw: o que está aqui é o JavaScript que o navegador recebe. Sem crases nem «${» aqui dentro.
const PACIENTE_JS = String.raw`(function(){
  if (window.top !== window || window.__secaoPacienteDD) return; window.__secaoPacienteDD = 1;
  var AGENTE = __AGENTE__, CONTAS = __CONTAS__, MARCA = 'data-dd-paciente', ESTILO = 'data-dd-paciente-estilo';
  var VALE_MS = 5 * 60000, RETRY_MS = 120000, TETO_MS = 20000; // TETO_MS: pedido sem resposta vira «Não consegui ler agora» (nunca «Lendo…» para sempre)
  var guarda = {}; // 'conta/conversa' -> { estado: 'lendo' | 'pronto' | 'erro', j, em, retry }
  var espera = null, chaveDoBloco = null;

  function sessao(){
    var m = document.cookie.match(/(?:^|; )cw_d_session_info=([^;]*)/); if (!m) return null;
    try { var j = JSON.parse(decodeURIComponent(m[1])); return j['access-token'] && j.client && j.uid ? { token: j['access-token'], client: j.client, uid: j.uid } : null; } catch (e) { return null; }
  }
  function contaDaUrl(){ var m = location.pathname.match(/\/accounts\/(\d+)/); return m ? m[1] : null; }
  function conversaDaUrl(){ var m = location.pathname.match(/\/conversations\/(\d+)/); return m ? Number(m[1]) : null; }
  function ligado(){ var c = contaDaUrl(); return document.documentElement.hasAttribute('data-dd-wap') && c !== null && CONTAS.indexOf(Number(c)) >= 0; }

  function css(){
    var R = 'html[data-dd-wap] [' + MARCA + ']';
    return R + '{display:block;box-sizing:border-box;margin:12px 16px 4px;padding:12px 14px 6px;border-radius:12px;background:var(--wa-painel,#fff);border:1px solid var(--wa-linha,rgba(11,20,26,.1));color:var(--wa-txt,#111b21);font:400 14px/20px var(--wa-fonte,"Helvetica Neue",Helvetica,Arial,sans-serif);--p-sub:var(--wa-sub,#667781);--p-ok:#0a6b3d;--p-atencao:#8a4b00;--p-linha:var(--wa-linha,rgba(11,20,26,.1))}'
      + 'html[data-dd-wap][data-wap-escuro] [' + MARCA + ']{--p-ok:#58d68d;--p-atencao:#f5b95b;background:var(--wa-cinza,#202c33)}'
      + R + ' .dd-p-topo{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin:0 0 6px}'
      + R + ' .dd-p-tit{font-weight:600;font-size:15px;line-height:22px;margin:0}'
      + R + ' .dd-p-nome{font-weight:600;font-size:14px;line-height:20px;margin:0 0 2px;overflow-wrap:anywhere}'
      + R + ' .dd-p-aviso{margin:6px 0 4px;padding:6px 10px;border-radius:8px;background:rgba(245,185,91,.22);color:var(--p-atencao);font-weight:500;font-size:13px;line-height:18px}'
      + R + ' .dd-p-linha{padding:7px 0;border-top:1px solid var(--p-linha)}'
      + R + ' .dd-p-linha:first-of-type{border-top:0}'
      + R + ' .dd-p-rot{display:block;font-weight:400;font-size:12.5px;line-height:17px;color:var(--p-sub);margin:0}'
      + R + ' .dd-p-txt{display:block;font-weight:500;font-size:14px;line-height:20px;margin:1px 0 0;overflow-wrap:anywhere}'
      + R + ' .dd-p-txt.dd-ok{color:var(--p-ok)}'
      + R + ' .dd-p-txt.dd-atencao{color:var(--p-atencao)}'
      + R + ' .dd-p-sub{margin:10px 0 0;padding:8px 0 2px;border-top:1px solid var(--p-linha);font-weight:600;font-size:13px;line-height:18px;color:var(--p-sub);text-transform:none}'
      + R + ' .dd-p-msg{margin:2px 0 8px;color:var(--p-sub)}'
      + R + ' .dd-p-nomes{margin:4px 0 8px;padding-left:18px}'
      + R + ' .dd-p-btn{margin:2px 0 8px;min-height:44px;padding:0 16px;border-radius:22px;border:1px solid var(--p-linha);background:transparent;color:inherit;font-weight:500;font-size:14px;line-height:20px;cursor:pointer}'
      + R + ' .dd-p-btn:focus-visible{outline:2px solid #0080f0;outline-offset:2px}';
  }
  function garantirEstilo(){
    if (document.querySelector('style[' + ESTILO + ']')) return;
    var st = document.createElement('style'); st.setAttribute(ESTILO, '1'); st.textContent = css();
    (document.head || document.documentElement).appendChild(st);
  }

  function el(tag, cls, txt){ var e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined && txt !== null) e.textContent = txt; return e; }
  function linha(l){
    var d = el('div', 'dd-p-linha');
    if (l.rotulo) d.appendChild(el('span', 'dd-p-rot', l.rotulo));
    d.appendChild(el('span', 'dd-p-txt' + (l.tom === 'ok' ? ' dd-ok' : l.tom === 'atencao' ? ' dd-atencao' : ''), l.texto));
    return d;
  }

  function bloco(e, chave, id, conta, s){
    var raiz = el('section'); raiz.setAttribute(MARCA, chave); raiz.setAttribute('aria-label', 'Dados do paciente na clínica');
    var topo = el('div', 'dd-p-topo'); topo.appendChild(el('h3', 'dd-p-tit', 'Paciente')); raiz.appendChild(topo);
    if (e.estado === 'lendo') { raiz.appendChild(el('p', 'dd-p-msg', 'Lendo o cadastro na clínica…')); return raiz; }
    if (e.estado === 'erro') {
      raiz.appendChild(el('p', 'dd-p-msg', 'Não consegui ler agora. Tente de novo em instantes.'));
      var b = el('button', 'dd-p-btn', 'Tentar de novo'); b.type = 'button';
      b.addEventListener('click', function(){ delete guarda[chave]; ler(chave, id, conta, sessao() || s); agendar(); });
      raiz.appendChild(b); return raiz;
    }
    var j = e.j;
    if (j.estado === 'nao_paciente') { raiz.appendChild(el('p', 'dd-p-msg', 'Ainda não é paciente. A clínica não tem cadastro de paciente com este telefone.')); return raiz; }
    if (j.estado === 'nao_conferido') {
      raiz.appendChild(el('p', 'dd-p-msg', 'Não deu para conferir pelo telefone se este contato já tem cadastro na clínica. Confirme o nome com o paciente e procure o cadastro na clínica.'));
      var b3 = el('button', 'dd-p-btn', 'Tentar de novo'); b3.type = 'button';
      b3.addEventListener('click', function(){ delete guarda[chave]; ler(chave, id, conta, sessao() || s); agendar(); });
      raiz.appendChild(b3); return raiz;
    }
    if (j.estado !== 'achou' && j.estado !== 'varios') { // «indisponivel» e qualquer estado que esta tela não conhece: nunca afirma nada
      raiz.appendChild(el('p', 'dd-p-msg', 'Não consegui ler agora. Tente de novo em instantes.'));
      var b2 = el('button', 'dd-p-btn', 'Tentar de novo'); b2.type = 'button';
      b2.addEventListener('click', function(){ delete guarda[chave]; ler(chave, id, conta, sessao() || s); agendar(); });
      raiz.appendChild(b2); return raiz;
    }
    if (j.estado === 'varios') {
      raiz.appendChild(el('p', 'dd-p-msg', 'Este telefone está em mais de um cadastro. Para não misturar as pessoas, nenhum dado é mostrado. Cadastros:'));
      var ul = el('ul', 'dd-p-nomes'); (j.nomes || []).forEach(function(n){ ul.appendChild(el('li', '', n)); }); raiz.appendChild(ul); return raiz;
    }
    // achou
    raiz.appendChild(el('p', 'dd-p-nome', 'Cadastro na clínica: ' + j.nome));
    if (j.aviso) raiz.appendChild(el('div', 'dd-p-aviso', j.aviso));
    (j.linhas || []).forEach(function(l){ raiz.appendChild(linha(l)); });
    raiz.appendChild(el('div', 'dd-p-sub', 'Pagamentos no Caixa'));
    ((j.pagamentos && j.pagamentos.linhas) || []).forEach(function(l){ raiz.appendChild(linha(l)); });
    return raiz;
  }

  function tirar(){ var b = document.querySelector('[' + MARCA + ']'); if (b) b.remove(); chaveDoBloco = null; }

  function ler(chave, id, conta, s){
    var e = guarda[chave] = { estado: 'lendo', j: null, em: Date.now(), retry: 0 };
    var ks = Object.keys(guarda); if (ks.length > 40) delete guarda[ks[0]];
    setTimeout(function(){ if (e.estado === 'lendo') { e.estado = 'erro'; e.retry = Date.now() + RETRY_MS; e.em = Date.now(); agendar(); } }, TETO_MS);
    fetch(AGENTE + '/api/public/paciente/conversa?conversa=' + id + '&conta=' + conta, { headers: { 'X-CW-Token': s.token, 'X-CW-Client': s.client, 'X-CW-Uid': s.uid } })
      .then(function(r){ if (!r.ok) throw new Error('paciente ' + r.status); return r.json(); })
      .then(function(j){ e.j = j && typeof j === 'object' ? j : { estado: 'indisponivel' }; e.estado = 'pronto'; e.em = Date.now(); if (e.j.estado === 'indisponivel' || e.j.estado === 'nao_conferido') e.retry = Date.now() + RETRY_MS; })
      .catch(function(){ e.estado = 'erro'; e.retry = Date.now() + RETRY_MS; })
      .then(function(){ agendar(); });
  }

  function passar(){
    espera = null;
    if (!ligado()) { tirar(); return; }
    var id = /\/app\/accounts\//.test(location.pathname) ? conversaDaUrl() : null, conta = contaDaUrl(), s = sessao();
    var lista = document.querySelector('section > div.max-w-sm.fixed .list-group');
    if (!id || !conta || !s || !lista || !lista.parentElement) { tirar(); return; }
    var chave = conta + '/' + id;
    if (chaveDoBloco !== null && chaveDoBloco !== chave) tirar(); // outra conversa: o bloco da anterior não vale
    var e = guarda[chave];
    if (e && e.estado === 'pronto' && Date.now() - e.em > VALE_MS) { delete guarda[chave]; e = undefined; }
    if (!e || ((e.estado === 'erro' || (e.estado === 'pronto' && (e.j.estado === 'indisponivel' || e.j.estado === 'nao_conferido'))) && Date.now() >= e.retry)) { if (document.visibilityState === 'visible') ler(chave, id, conta, s); e = guarda[chave]; }
    // sem telefone (Instagram) ou caixa sem clínica: o bloco não aparece
    if (!e || (e.estado === 'pronto' && (e.j.estado === 'sem_telefone' || e.j.estado === 'sem_franquia'))) { tirar(); return; }
    var pai = lista.parentElement;
    var atual = pai.querySelector(':scope > [' + MARCA + ']');
    var assinatura = chave + '|' + e.estado + '|' + (e.j ? e.j.estado : '') + '|' + e.em;
    if (atual && atual.getAttribute(MARCA + '-v') === assinatura) { chaveDoBloco = chave; return; }
    if (atual) atual.remove();
    garantirEstilo();
    var novo = bloco(e, chave, conversaDaUrl(), conta, s); novo.setAttribute(MARCA + '-v', assinatura);
    var antes = pai.querySelector(':scope > [data-wap-midia]') || lista;
    // a lista não pula: quem lia mais embaixo continua lendo o mesmo trecho; no topo, fica no topo
    var rol = pai; while (rol && rol !== document.body && rol.scrollHeight <= rol.clientHeight + 5) rol = rol.parentElement;
    var t0 = rol && rol !== document.body ? rol.scrollTop : 0, h0 = rol && rol !== document.body ? rol.scrollHeight : 0;
    pai.insertBefore(novo, antes);
    if (rol && rol !== document.body && t0 > 0) rol.scrollTop = t0 + (rol.scrollHeight - h0);
    chaveDoBloco = chave;
  }
  // freio: no máximo uma passada a cada 400 ms, por mais que o Chatwoot mexa na tela (o Vue mexe muito)
  function agendar(){ if (!espera) espera = setTimeout(passar, 400); }
  new MutationObserver(agendar).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('visibilitychange', agendar);
  setInterval(agendar, 30000);
  agendar();
})();`;

/** O JavaScript da seção «Paciente», pronto para ir no `menu.js`; vazio sem `CHATWOOT_SECAO_PACIENTE_CONTAS`. `agente` = a origem do servidor, já em JSON. A lista de contas vai DENTRO do script: conta fora dela não pede nem desenha nada. */
export function secaoPacienteJs(agente: string, env: NodeJS.ProcessEnv = process.env): string {
  const contas = contasDaSecaoPaciente(env);
  if (contas.length === 0) return '';
  return _secaoPacienteJsSemChave(agente, contas);
}

/** Só para a prévia e os testes: o script sem olhar a chave (as contas entram por parâmetro). */
export function _secaoPacienteJsSemChave(agente: string, contas: readonly number[] = [1]): string {
  return PACIENTE_JS.split('__AGENTE__').join(agente).split('__CONTAS__').join(JSON.stringify(contas));
}
