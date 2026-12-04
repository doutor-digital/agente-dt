/**
 * Botão «Pausar a Sofia» VISÍVEL na conversa do CRM (Chatwoot) — pedido das unidades (26/11/2026) e do João (04/12/2026): pausar/devolver a Sofia numa
 * conversa só existia dentro do painel da assistente (botão azul redondo), que ninguém abre. Aqui vira uma faixa no topo da conversa aberta, escrita
 * para quem não é técnica (secretária, recepcionista), sem treinamento:
 *  - verde:   «🤖 A Sofia está respondendo este paciente» + «Pausar a Sofia» (pergunta antes, na própria faixa, dizendo o que acontece);
 *  - laranja: «✋ Você está atendendo — a Sofia não responde este paciente» + «Devolver para a Sofia», com quem pausou, desde quando (horário do
 *    computador de quem olha) e quando ela volta sozinha (ao clicar em «Resolver»: é a regra de chatwoot-pausa.ts, não há relógio);
 *  - depois do clique a faixa mostra o resultado na hora («Pronto! …»), sem recarregar a página; se falhar: «Não consegui pausar agora. Tente de novo ou chame o suporte.».
 * Nenhuma palavra técnica aparece na tela (IA, bot, etiqueta, erro 422…).
 *
 * NÃO é uma pausa nova: usa a que já existe (`chatwoot-pausa.ts`, etiqueta `ia-pausada`) pelos MESMOS endpoints do painel
 * (`GET/POST /api/public/assistente/pausa`, com o login de quem clicou: a atribuição e a nota saem no nome dela). Pausar faz o que o painel faz:
 * pausa e a conversa passa a ser de quem clicou (por isso a faixa pergunta antes). Devolver tira a pausa. A leitura do estado roda ao abrir a
 * conversa e, com a aba à vista, de novo quando já passaram 90 s da última (o relógio bate a cada 30 s).
 *
 * Só aparece onde há Sofia: o servidor responde 422 para conversa de caixa sem IA (histórico, API de treinamento) e `sofia: false` para unidade com a
 * Sofia do CRM desligada (`chatwoot-ia`), e aí a faixa não é criada. Conta sem nenhuma caixa de IA nunca vê nada. Só visual no navegador: nada é gravado sem o clique.
 *
 * Chave: LIGADO por padrão (decisão do João, 04/12/2026); `CHATWOOT_BOTAO_PAUSAR=0` tira o bloco do `menu.js` (vale em até 5 min, o cache do navegador).
 * Bloco INDEPENDENTE dentro do `menu.js` (`;try{ … }catch(e){}`): se falhar ao executar, o menu, a assistente, o guia e o selo seguem. O nó entra uma vez
 * (nunca é reposicionado: o selo da Sofia também usa o topo da conversa e as duas barras não brigam por lugar).
 */

export const botaoPausarLigado = (env: NodeJS.ProcessEnv = process.env): boolean => String(env.CHATWOOT_BOTAO_PAUSAR ?? '').trim() !== '0';

// String.raw: o que está aqui é o JavaScript que o navegador recebe. Sem crases nem «${» aqui dentro.
const PAUSAR_JS = String.raw`(function(){
  if (window.top !== window || window.__botaoPausarDD) return; window.__botaoPausarDD = 1;
  var AGENTE = __AGENTE__, BARRA = 'data-dd-pausar', ESTILO = 'data-dd-pausar-estilo';
  var est = { chave: null, pronto: false, aplicavel: false, pausada: false, por: null, em: null, resolvida: false, geracao: 0, buscando: false, ultima: 0, ocupado: false, confirmando: false, erro: '', aviso: '', avisoAte: 0, retry: 0 };
  var espera = null;

  function sessao(){
    var m = document.cookie.match(/(?:^|; )cw_d_session_info=([^;]*)/); if (!m) return null;
    try { var j = JSON.parse(decodeURIComponent(m[1])); return j['access-token'] && j.client && j.uid ? { token: j['access-token'], client: j.client, uid: j.uid } : null; } catch (e) { return null; }
  }
  function contaDaUrl(){ var m = location.pathname.match(/\/accounts\/(\d+)/); return m ? m[1] : null; }
  function conversaDaUrl(){ var m = location.pathname.match(/\/conversations\/(\d+)/); return m ? Number(m[1]) : null; }
  function cabecalhos(s, comCorpo){
    var h = { 'X-CW-Token': s.token, 'X-CW-Client': s.client, 'X-CW-Uid': s.uid };
    if (comCorpo) h['Content-Type'] = 'application/json';
    return h;
  }
  function dois(n){ return (n < 10 ? '0' : '') + n; }
  // «hoje às 14:32» / «ontem às 14:32» / «03/12 às 14:32», no horário do computador de quem está olhando
  function quando(iso){
    var d = iso ? new Date(iso) : null; if (!d || isNaN(d.getTime())) return '';
    var hoje = new Date(), ontem = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - 1);
    var hora = dois(d.getHours()) + ':' + dois(d.getMinutes());
    if (d.toDateString() === hoje.toDateString()) return 'hoje às ' + hora;
    if (d.toDateString() === ontem.toDateString()) return 'ontem às ' + hora;
    return dois(d.getDate()) + '/' + dois(d.getMonth() + 1) + ' às ' + hora;
  }
  // quem pausou, em português simples: o nome de quem clicou, ou «a clínica respondeu pelo celular»
  function detalhePausada(){
    var q = quando(est.em), por = est.por;
    var quem = !por ? 'Pausada' : por === 'celular' ? 'Pausada porque a clínica respondeu pelo celular' : 'Pausada por ' + por;
    // a volta sozinha é a regra do servidor: a conversa MUDAR para resolvida. Se já está resolvida, clicar em «Resolver» não existe: manda devolver à mão
    return quem + (q ? ' ' + q : '') + (est.resolvida ? '. Esta conversa já está resolvida: clique em «Devolver para a Sofia» quando quiser que ela volte.' : '. Ela volta sozinha quando você clicar em «Resolver» nesta conversa.');
  }

  function css(){
    var B = '[' + BARRA + ']', BP = '[' + BARRA + '="pausada"]', BC = '[' + BARRA + '="confirmar"]';
    return B + '{display:flex;flex-wrap:wrap;align-items:center;gap:10px 16px;padding:12px 16px;font:500 14px/20px Inter,-apple-system,system-ui,"Segoe UI",Roboto,Arial,sans-serif;background:#e6f6ea;color:#124d2a;border-bottom:1px solid #b9e2c6;border-left:6px solid #1b7f45}'
      + B + ' .dd-txt{flex:1 1 260px;min-width:0}'
      + B + ' .dd-tit{display:block;font-weight:700;font-size:15px;line-height:21px}'
      + B + ' .dd-sub{display:block;margin-top:2px;font-weight:500;font-size:13px;line-height:18px;opacity:.9}'
      + B + ' .dd-ok{color:#0b5d2e;font-weight:700;opacity:1}'
      + B + ' .dd-erro{color:#a4161a;font-weight:700;opacity:1}'
      + B + ' .dd-bts{display:flex;flex-wrap:wrap;gap:8px;flex-shrink:0}'
      + B + ' button{border:2px solid transparent;border-radius:10px;min-height:40px;padding:8px 18px;font-family:inherit;font-weight:700;font-size:14px;line-height:20px;cursor:pointer;color:#fff}'
      + B + ' button.dd-laranja{background:#c2570a;border-color:#c2570a}'
      + B + ' button.dd-laranja:hover{background:#a54808}'
      + B + ' button.dd-verde{background:#1b7f45;border-color:#1b7f45}'
      + B + ' button.dd-verde:hover{background:#156837}'
      + B + ' button.dd-neutro{background:#fff;border-color:#9aa5b1;color:#1f2d3d}'
      + B + ' button.dd-neutro:hover{background:#f1f4f8}'
      + B + ' button:focus-visible{outline:3px solid #1f93ff;outline-offset:2px}'
      + B + ' button:disabled{opacity:.6;cursor:default}'
      + BP + '{background:#fff1e0;color:#6b3300;border-bottom-color:#f5d0a0;border-left-color:#c2570a}'
      + BP + ' .dd-ok{color:#0b5d2e}'
      + BC + '{background:#fff8e1;color:#5c4400;border-bottom-color:#f0dc9a;border-left-color:#c2570a}'
      + '.dark ' + B + '{background:#16301f;color:#cdeed9;border-bottom-color:#25503a;border-left-color:#2fae6a}'
      + '.dark ' + BP + '{background:#3a2410;color:#ffd9ad;border-bottom-color:#6b4a14;border-left-color:#e8892b}'
      + '.dark ' + BC + '{background:#3a3010;color:#ffe9a8;border-bottom-color:#6b5a14;border-left-color:#e8892b}'
      + '.dark ' + B + ' .dd-ok{color:#8be0ae}'
      + '.dark ' + B + ' .dd-erro{color:#ff9a9d}'
      + '.dark ' + B + ' button.dd-neutro{background:#2d3646;border-color:#475166;color:#d7dde8}';
  }
  function garantirEstilo(){
    if (document.querySelector('style[' + ESTILO + ']')) return;
    var st = document.createElement('style'); st.setAttribute(ESTILO, '1'); st.textContent = css();
    (document.head || document.documentElement).appendChild(st);
  }

  // o estado da pausa desta conversa, do servidor (o mesmo do painel da assistente). 422/404: conversa sem Sofia, não volta a perguntar; erro de rede: tenta de novo em 1 min
  function ler(id, conta, s){
    var g = est.geracao; // um clique que termina enquanto esta leitura está na rua deixa a resposta dela velha: descarta
    est.buscando = true; est.ultima = Date.now();
    fetch(AGENTE + '/api/public/assistente/pausa?conversa=' + id + '&conta=' + conta, { headers: cabecalhos(s, false) })
      .then(function(r){
        if (est.chave !== conta + '/' + id) return;
        if (r.status === 422) { est.pronto = true; est.aplicavel = false; return; } // conversa de caixa sem Sofia: definitivo, não volta a perguntar (volta ao trocar de conversa)
        if (!r.ok) throw new Error('pausa ' + r.status); // login que girou, permissão passageira, servidor: tenta de novo mais tarde (e a faixa que já está na tela fica)
        return r.json().then(function(j){ if (est.chave !== conta + '/' + id || est.ocupado || g !== est.geracao) return; est.pronto = true; est.aplicavel = !!j && typeof j.pausada === 'boolean' && j.sofia !== false; est.pausada = !!(j && j.pausada); est.por = j && j.por ? String(j.por) : null; est.em = j && j.em ? String(j.em) : null; est.resolvida = !!(j && j.resolvida); });
      })
      .catch(function(){ est.retry = Date.now() + 120000; })
      .then(function(){ est.buscando = false; agendar(); });
  }
  // o clique de verdade (pausar ou devolver): grava, e a faixa mostra na hora o que aconteceu
  function executar(id, conta, queria){
    var s = sessao(); if (!s || est.ocupado) return;
    est.ocupado = true; est.geracao++; est.confirmando = false; est.erro = ''; est.aviso = ''; agora();
    fetch(AGENTE + '/api/public/assistente/pausa?conta=' + conta, { method: 'POST', headers: cabecalhos(s, true), body: JSON.stringify({ conversa: id, acao: queria }) })
      .then(function(r){ return r.json().catch(function(){ return {}; }).then(function(j){ if (!r.ok) throw new Error('falhou'); return j; }); })
      .then(function(j){
        if (est.chave !== conta + '/' + id) return;
        if (j.sofia === false) { est.aplicavel = false; return; }
        if (!!j.pausada !== (queria === 'pausar')) throw new Error('nao mudou'); // o servidor releu a conversa: se não está como pedido, não diz que deu certo
        est.pausada = !!j.pausada; est.por = j.por ? String(j.por) : null; est.em = j.em ? String(j.em) : null; est.resolvida = !!j.resolvida;
        est.aviso = queria === 'pausar' ? '✓ Pronto! A Sofia parou de responder este paciente. A conversa está com você.' : '✓ Pronto! A Sofia voltou a responder este paciente.';
        est.avisoAte = Date.now() + 8000; setTimeout(agora, 8100);
      })
      .catch(function(){ if (est.chave !== conta + '/' + id) return; est.erro = queria === 'pausar' ? 'pausar' : 'devolver'; est.avisoAte = Date.now() + 9000; setTimeout(function(){ est.erro = ''; agora(); }, 9100); })
      .then(function(){ est.ocupado = false; est.geracao++; est.ultima = Date.now(); agora(); });
  }

  function tirar(){ var b = document.querySelector('[' + BARRA + ']'); if (b) b.remove(); }
  function botao(classe, texto, dica, fn){
    var b = document.createElement('button'); b.type = 'button'; b.className = classe; b.textContent = texto; if (dica) b.title = dica; b.onclick = fn; return b;
  }
  function desenhar(id, conta){
    var wrap = document.querySelector('.conversation-details-wrap');
    if (!wrap) { tirar(); return; }
    var b = wrap.querySelector(':scope > [' + BARRA + ']');
    if (!b) {
      tirar();
      b = document.createElement('div'); b.setAttribute('role', 'status'); b.setAttribute('aria-live', 'polite');
      wrap.insertBefore(b, wrap.firstChild); // uma vez só: nunca é reposicionado (o selo da Sofia também usa o topo)
    }
    if (est.pausada) est.confirmando = false; // alguém já pausou (outra pessoa, ou o celular): não pergunta mais
    var modo = est.confirmando ? 'confirmar' : est.pausada ? 'pausada' : 'ativa';
    var titulo, sub = '', subClasse = '', botoes = [];
    var vivo = Date.now() < est.avisoAte;
    if (est.confirmando) {
      titulo = 'A Sofia vai parar de responder este paciente e a conversa fica com você. Pausar?';
      botoes = [botao('dd-laranja', 'Sim, pausar', '', function(){ executar(id, conta, 'pausar'); }), botao('dd-neutro', 'Não, deixar como está', '', function(){ est.confirmando = false; agora(); })];
    } else if (est.pausada) {
      titulo = '✋ Você está atendendo — a Sofia não responde este paciente';
      sub = detalhePausada();
      botoes = [botao('dd-verde', est.ocupado ? 'Aguarde…' : 'Devolver para a Sofia', 'A Sofia volta a responder as próximas mensagens deste paciente', function(){ executar(id, conta, 'reativar'); })];
    } else {
      titulo = '🤖 A Sofia está respondendo este paciente';
      sub = 'Para conversar sem a Sofia, clique em «Pausar a Sofia».';
      botoes = [botao('dd-laranja', est.ocupado ? 'Aguarde…' : 'Pausar a Sofia', 'A Sofia para de responder este paciente e a conversa fica com você', function(){ est.confirmando = true; agora(); })];
    }
    if (est.ocupado) { sub = 'Um instante…'; botoes.forEach(function(x){ x.disabled = true; }); }
    else if (est.erro && vivo) { sub = est.erro === 'pausar' ? 'Não consegui pausar agora. Tente de novo ou chame o suporte.' : 'Não consegui devolver agora. Tente de novo ou chame o suporte.'; subClasse = 'dd-erro'; }
    else if (est.aviso && vivo) { sub = est.aviso; subClasse = 'dd-ok'; }
    b.setAttribute(BARRA, modo);
    // reconstrói só o miolo (poucos nós) e só quando algo mudou: o Vue do Chatwoot mexe muito na tela e o observador não pode entrar em ciclo
    var assinatura = modo + '|' + titulo + '|' + sub + '|' + subClasse + '|' + est.ocupado;
    if (b.getAttribute('data-dd-ass') === assinatura) return;
    b.setAttribute('data-dd-ass', assinatura);
    while (b.firstChild) b.removeChild(b.firstChild);
    var t = document.createElement('div'); t.className = 'dd-txt';
    var a = document.createElement('span'); a.className = 'dd-tit'; a.textContent = titulo; t.appendChild(a);
    if (sub) { var c = document.createElement('span'); c.className = 'dd-sub' + (subClasse ? ' ' + subClasse : ''); c.textContent = sub; t.appendChild(c); }
    var bts = document.createElement('div'); bts.className = 'dd-bts'; botoes.forEach(function(x){ bts.appendChild(x); });
    b.appendChild(t); b.appendChild(bts);
  }

  function passar(){
    espera = null;
    var id = /\/app\/accounts\//.test(location.pathname) ? conversaDaUrl() : null, conta = contaDaUrl(), s = sessao();
    if (!id || !conta || !s) { tirar(); return; }
    var chave = conta + '/' + id;
    if (est.chave !== chave) { est.chave = chave; est.pronto = false; est.aplicavel = false; est.pausada = false; est.por = null; est.em = null; est.resolvida = false; est.erro = ''; est.aviso = ''; est.confirmando = false; est.retry = 0; tirar(); } // outra conversa: o estado da anterior não vale
    if (!est.buscando && !est.ocupado && document.visibilityState === 'visible') {
      if (!est.pronto && Date.now() >= est.retry) ler(id, conta, s);
      else if (est.pronto && est.aplicavel && Date.now() - est.ultima > 90000) ler(id, conta, s);
    }
    if (est.pronto && est.aplicavel) { garantirEstilo(); desenhar(id, conta); } else tirar();
  }
  // freio: no máximo uma passada a cada 400 ms, por mais que o Chatwoot mexa na tela (o Vue mexe muito)
  function agendar(){ if (!espera) espera = setTimeout(passar, 400); }
  // depois de um clique a resposta tem que ser imediata (a pessoa está olhando para a faixa): passa já, sem esperar o freio
  function agora(){ if (espera) { clearTimeout(espera); espera = null; } passar(); }
  new MutationObserver(agendar).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('visibilitychange', agendar);
  setInterval(agendar, 30000); // o relógio bate a cada 30 s; só relê o servidor quando já passaram 90 s da última leitura e a aba está à vista (a equipe pode ter respondido pelo celular)
  agendar();
})();`;

/** O JavaScript do botão, pronto para ir no `menu.js`; vazio só com `CHATWOOT_BOTAO_PAUSAR=0`. `agente` = a origem do servidor, já em JSON. */
export function botaoPausarJs(agente: string, env: NodeJS.ProcessEnv = process.env): string {
  if (!botaoPausarLigado(env)) return '';
  return PAUSAR_JS.split('__AGENTE__').join(agente);
}
