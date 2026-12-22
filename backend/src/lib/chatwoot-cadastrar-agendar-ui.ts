/**
 * «Cadastrar e agendar» VISÍVEL na caixa de texto do CRM (Chatwoot) — pedido do João (11/12/2026: «as meninas podem cadastrar o lead pelo ícone e agendar também»). Tela e regras APROVADAS por ele na prévia
 * (`scratchpad/crm-front/ap/agendar.js`); aqui a tela GRAVA de verdade, pelo servidor (`controllers/cadastrar-agendar.controller.ts`, regras em `chatwoot-cadastrar-agendar.ts`).
 *
 *  - o ícone 📅 (calendário com «+») entra DEPOIS do ⚡ «Respostas rápidas» (sem o ⚡, no fim da fila de ícones do campo). Só aparece quando o servidor diz
 *    que a unidade desta conversa tem a chave ligada (`GET /api/public/agendar/estado`): nas outras unidades nada muda e o 📅 nem é desenhado;
 *  - o cartão branco tem Cadastro (nome, telefone, origem), Consulta (tipo, dia, horário) e Pagamento (valor, quem agendou, antecipado, recado para a central de agendamento, o GAC). Origem e tipo vêm da franquia (a origem do anúncio
 *    já vem marcada quando dá). Os horários são SÓ os livres da agenda da franquia no dia escolhido (os que a Sofia oferece): não há campo para digitar um horário;
 *  - «Agendar» (ou «Remarcar», quando o paciente já tem consulta) grava na franquia e no cartão. Se a franquia recusar, NADA grava no CRM e o cartão mostra o motivo em português simples;
 *  - depois de marcar, a mensagem de confirmação aparece PRONTA na caixa de texto (nunca é enviada daqui). Se o campo não aceitar texto, o cartão mostra a mensagem com «Copiar»;
 *  - fonte DM Sans, HOSPEDADA no nosso servidor (nunca o Google Fonts); o ⚡ e o 📅 ficam como os ícones nativos: Phosphor de 14 px, traço fino, #54656f, com ~10 px de folga até o texto.
 *
 * Mesmo padrão do botão «Pausar a Sofia»: o login de quem está no Chatwoot (cookie da sessão) vai em cabeçalhos próprios SÓ para este servidor; a conta, a conversa e a unidade são conferidas lá.
 * Todo texto que vem do servidor (nome do paciente, nomes de origem) entra por `textContent`: nada vira HTML. Chave: `CHATWOOT_CADASTRAR_AGENDAR_SLUGS` (por unidade; padrão DESLIGADA). Sem nenhuma unidade ligada o bloco
 * nem entra no `menu.js`. Bloco INDEPENDENTE dentro do `menu.js` (`;try{ … }catch(e){}`): se falhar, o resto segue.
 */
import { CAMINHO_DA_FONTE } from './fonte-dm-sans.js';

/** O CSS do cartão e dos ícones. Sem barra invertida (vai dentro de String.raw) e sem crases. */
const CSS = String.raw`
[data-dd-ag-bt] svg,[data-ap-resp] svg{display:block;flex-shrink:0}
[data-dd-ag-bt]{color:var(--wa-ic,#54656f)}
#dd-ag{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(11,20,26,.42)}
#dd-ag .card{width:min(600px,100%);max-height:min(680px,100%);display:flex;flex-direction:column;background:#fff;color:#111b21;border-radius:14px;overflow:hidden;box-shadow:0 18px 50px rgba(11,20,26,.28);animation:ddagIn .16s ease-out}
@keyframes ddagIn{from{transform:translateY(8px);opacity:.4}to{transform:none;opacity:1}}
@media (prefers-reduced-motion:reduce){#dd-ag .card{animation:none}}
#dd-ag .card,#dd-ag .card *{font-family:"DM Sans DD",system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif!important;box-sizing:border-box}
#dd-ag .topo{display:flex;align-items:center;gap:12px;padding:14px 10px 14px 20px;border-bottom:1px solid #e9edef}
#dd-ag .topo .ic{width:34px;height:34px;border-radius:50%;background:#e7f8f1;color:#008069;display:flex;align-items:center;justify-content:center;flex:none}
#dd-ag .topo b{display:block;font-size:16.5px;font-weight:700;letter-spacing:-.01em;color:#111b21}
#dd-ag .topo small{display:block;font-size:12.5px;color:#667781;margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#dd-ag .topo .tt{flex:1;min-width:0}
#dd-ag .x{width:34px;height:34px;border:0;border-radius:50%;background:transparent;color:#667781;font-size:17px;cursor:pointer}
#dd-ag .x:hover{background:#f0f2f5}
#dd-ag .corpo{flex:1;min-height:0;overflow:auto;padding:16px 20px 6px}
#dd-ag .corpo.feito .sec{display:none}
#dd-ag h3{margin:6px 0 10px;font-size:11.5px;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:#8696a0}
#dd-ag .sec + .sec{margin-top:14px;padding-top:14px;border-top:1px solid #f0f2f5}
#dd-ag .grade{display:grid;grid-template-columns:1fr 1fr;gap:10px 12px}
#dd-ag .grade .larga{grid-column:1/-1}
#dd-ag label{display:block}
#dd-ag .rot{display:block;margin:0 0 7px;font-size:12.5px;color:#54656f}
#dd-ag .rot small{color:#8696a0;font-size:11.5px}
#dd-ag label > span{display:block;margin:0 0 5px;font-size:12.5px;color:#54656f}
#dd-ag select{height:36px;padding:0 10px;border:1px solid #d1d7db;border-radius:8px;background:#fff;color:#3b4a54;font-size:13.5px;max-width:100%;width:220px}
#dd-ag input,#dd-ag textarea{width:100%;min-width:0;padding:0 11px;border:1px solid #d1d7db;border-radius:8px;background:#fff;color:#111b21;font-size:14px}
#dd-ag input{height:38px}
#dd-ag textarea{height:64px;padding:8px 11px;resize:vertical;line-height:1.4}
#dd-ag input:focus,#dd-ag textarea:focus,#dd-ag select:focus{outline:0;border-color:#00a884;box-shadow:0 0 0 3px rgba(0,168,132,.15)}
#dd-ag input[readonly]{background:#f7f8fa;border-color:#f0f2f5;color:#3b4a54}
#dd-ag .ops{display:flex;gap:6px;flex-wrap:wrap}
#dd-ag .ops button{height:32px;padding:0 12px;border:1px solid #d1d7db;border-radius:16px;background:#fff;color:#3b4a54;font-size:13px;cursor:pointer;white-space:nowrap}
#dd-ag .ops button:hover{border-color:#00a884}
#dd-ag .ops button[aria-pressed=true]{background:#e7f8f1;border-color:#00a884;color:#008069;font-weight:600}
#dd-ag .linha{display:flex;gap:8px;align-items:center;margin-top:8px}
#dd-ag .linha input{width:auto;flex:0 0 150px}
#dd-ag .linha small{font-size:12px;color:#8696a0}
#dd-ag .nota{margin:0;font-size:13px;color:#667781}
#dd-ag .aviso{margin:0 0 12px;padding:9px 12px;border-radius:10px;background:#fff7e6;color:#7a5200;font-size:13px}
#dd-ag .aviso.erro{background:#fdecea;color:#9b1c1c}
#dd-ag .aviso.ok{background:#e7f8f1;color:#0b5d3b}
#dd-ag .copia{margin:0 0 12px}
#dd-ag .copia textarea{height:150px;font-size:13px}
#dd-ag .copia button{margin-top:6px;height:32px;padding:0 14px;border:1px solid #00a884;border-radius:16px;background:#fff;color:#008069;font-size:13px;cursor:pointer}
#dd-ag .rodape{display:flex;align-items:center;gap:10px;padding:12px 16px 12px 20px;border-top:1px solid #e9edef}
#dd-ag .resumo{flex:1;min-width:0;font-size:13px;color:#3b4a54;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#dd-ag .resumo.vazio{color:#8696a0}
#dd-ag .resumo.ok{color:#008069;white-space:normal}
#dd-ag .cancel{height:38px;padding:0 14px;border:0;border-radius:19px;background:transparent;color:#54656f;font-size:13.5px;cursor:pointer}
#dd-ag .cancel:hover{background:#f0f2f5}
#dd-ag .ir{height:38px;padding:0 20px;border:0;border-radius:19px;background:#00a884;color:#fff;font-size:14px;font-weight:600;cursor:pointer;white-space:nowrap}
#dd-ag .ir:hover{background:#06cf9c}
#dd-ag .ir:disabled{background:#f0f2f5;color:#8696a0;cursor:default}
#dd-ag button:focus-visible{outline:2px solid #00a884;outline-offset:2px}
@media (max-width:640px){#dd-ag{padding:0;align-items:stretch}#dd-ag .card{max-height:none;border-radius:0}#dd-ag .grade{grid-template-columns:1fr}}
`;

// O JavaScript que o navegador recebe. Sem crases nem «${» aqui dentro (o CSS entra por __CSS__).
const AGENDAR_JS = String.raw`(function(){
  if (window.top !== window || window.__cadastrarAgendarDD) return; window.__cadastrarAgendarDD = 1;
  var AGENTE = __AGENTE__, FONTE = __FONTE__, BT = 'data-dd-ag-bt', ESTILO = 'data-dd-ag-estilo';
  var est = { chave: null, pronto: false, ligado: false, retry: 0, buscando: false };
  var espera = null, aberto = null;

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
  // chama o servidor com o login de quem clicou; resolve { ok, status, j } (j = {} se não veio JSON)
  function api(metodo, caminho, id, conta, corpo){
    var s = sessao(); if (!s) return Promise.reject(new Error('sem sessao'));
    var init = { method: metodo, headers: cabecalhos(s, metodo === 'POST') };
    if (metodo === 'POST') init.body = JSON.stringify(corpo || {});
    return fetch(AGENTE + caminho + (caminho.indexOf('?') < 0 ? '?' : '&') + 'conta=' + conta, init).then(function(r){
      return r.json().then(function(j){ return { ok: r.ok, status: r.status, j: j || {} }; }, function(){ return { ok: r.ok, status: r.status, j: {} }; });
    });
  }

  // ── ícones: Phosphor de 14 px, traço fino ──
  var NS = 'http://www.w3.org/2000/svg';
  function ph(corpo){
    var s = document.createElementNS(NS, 'svg');
    s.setAttribute('width', '14'); s.setAttribute('height', '14'); s.setAttribute('viewBox', '0 0 256 256'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor');
    s.setAttribute('stroke-width', '16'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true'); s.style.display = 'block';
    corpo.forEach(function(c){ var e = document.createElementNS(NS, c[0]); Object.keys(c[1]).forEach(function(k){ e.setAttribute(k, c[1][k]); }); s.appendChild(e); });
    return s;
  }
  function icoCalendario(){ return ph([['rect', { x: 40, y: 40, width: 176, height: 176, rx: 8 }], ['line', { x1: 176, y1: 24, x2: 176, y2: 56 }], ['line', { x1: 80, y1: 24, x2: 80, y2: 56 }], ['line', { x1: 40, y1: 88, x2: 216, y2: 88 }], ['line', { x1: 128, y1: 120, x2: 128, y2: 184 }], ['line', { x1: 96, y1: 152, x2: 160, y2: 152 }]]); }
  function icoCalendarioGrande(){ var s = icoCalendario(); s.setAttribute('width', '20'); s.setAttribute('height', '20'); return s; }

  // ── ajudas de tela ──
  function el(tag, classe, texto){ var e = document.createElement(tag); if (classe) e.className = classe; if (texto != null) e.textContent = texto; return e; }
  function fone(p){ var d = String(p || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, ''); return d.length >= 10 ? '(' + d.slice(0, 2) + ') ' + d.slice(2, -4) + '-' + d.slice(-4) : d; }
  var DS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  function partes(s){ var a = s.split('-').map(Number); return new Date(a[0], a[1] - 1, a[2]); }
  function rotDia(s, hoje){
    var x = partes(s), h = partes(hoje), dif = Math.round((x - h) / 864e5);
    return dif === 0 ? 'Hoje' : dif === 1 ? 'Amanhã' : DS[x.getDay()] + ' ' + s.slice(8, 10) + '/' + s.slice(5, 7);
  }
  function dmy(s){ return s.slice(8, 10) + '/' + s.slice(5, 7); }
  var PAG = [['pagou', 'Pagou antecipado'], ['aguardando', 'Aguardando pagamento'], ['no-dia', 'Paga no dia']];

  function garantirEstilo(){
    if (document.querySelector('style[' + ESTILO + ']')) return;
    var st = document.createElement('style'); st.setAttribute(ESTILO, '1');
    st.textContent = '@font-face{font-family:"DM Sans DD";src:url("' + FONTE + '") format("woff2");font-weight:100 1000;font-display:swap}' + __CSS__;
    (document.head || document.documentElement).appendChild(st);
  }

  // ── o cartão ──
  function fechar(){
    if (!aberto) return;
    document.removeEventListener('keydown', aberto.tecla, true);
    if (aberto.p.parentNode) aberto.p.parentNode.removeChild(aberto.p);
    aberto = null;
  }
  function esc(t){ return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  // escreve a confirmação no campo de mensagem (NUNCA envia). Linha em branco = parágrafo; as demais quebras = quebra de linha simples (não uma linha em branco entre todas). Cola como HTML + texto;
  // se o campo não colar, escreve bloco a bloco. false = o campo não aceitou
  function escreverNoCampo(texto){
    var ed = document.querySelector('.reply-box .ProseMirror'); if (!ed || ed.getAttribute('contenteditable') === 'false') return false;
    ed.focus();
    var sel = window.getSelection && window.getSelection(), r = document.createRange();
    if (sel) { r.selectNodeContents(ed); r.collapse(false); sel.removeAllRanges(); sel.addRange(r); }
    var antes = String(ed.textContent || '').replace(/^\s+|\s+$/g, ''), blocos = String(texto).split(/\n{2,}/);
    var html = (antes ? '<p><br></p>' : '') + blocos.map(function(b){ return '<p>' + b.split('\n').map(esc).join('<br>') + '</p>'; }).join('');
    try {
      var dt = new DataTransfer(); dt.setData('text/html', html); dt.setData('text/plain', (antes ? '\n\n' : '') + texto);
      ed.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    } catch (e) { /* cai no plano B */ }
    if (String(ed.textContent || '').indexOf('Agendamento confirmado') >= 0) return true;
    try {
      if (antes) document.execCommand('insertParagraph');
      blocos.forEach(function(b, i){
        if (i) document.execCommand('insertParagraph');
        b.split('\n').forEach(function(l, j){ if (j) document.execCommand('insertLineBreak'); if (l) document.execCommand('insertText', false, l); });
      });
    } catch (e2) { return false; }
    return String(ed.textContent || '').indexOf('Agendamento confirmado') >= 0;
  }

  function abrir(){
    var id = conversaDaUrl(), conta = contaDaUrl(); if (!id || !conta || aberto) return;
    garantirEstilo();
    var p = el('div'); p.id = 'dd-ag';
    var card = el('div', 'card'); card.setAttribute('role', 'dialog'); card.setAttribute('aria-modal', 'true'); card.setAttribute('aria-label', 'Cadastrar e agendar');
    p.appendChild(card);
    var topo = el('div', 'topo'), ic = el('span', 'ic'), tt = el('div', 'tt'), x = el('button', 'x', '✕');
    ic.appendChild(icoCalendarioGrande()); x.type = 'button'; x.setAttribute('aria-label', 'Fechar');
    var titulo = el('b', null, 'Cadastrar e agendar'), sub = el('small', null, 'Carregando…');
    tt.appendChild(titulo); tt.appendChild(sub); topo.appendChild(ic); topo.appendChild(tt); topo.appendChild(x);
    var corpo = el('div', 'corpo'), rodape = el('div', 'rodape'), resumo = el('div', 'resumo vazio', ''), cancel = el('button', 'cancel', 'Cancelar'), ir = el('button', 'ir', 'Agendar');
    cancel.type = 'button'; ir.type = 'button'; ir.disabled = true;
    rodape.appendChild(resumo); rodape.appendChild(cancel); rodape.appendChild(ir);
    card.appendChild(topo); card.appendChild(corpo); card.appendChild(rodape);
    corpo.appendChild(el('p', 'nota', 'Lendo as listas da clínica…'));
    var A = { p: p, id: id, conta: conta, chave: conta + '/' + id, ocupado: false, feito: false, d: null, e: null, horas: { dia: '', estado: 'vazio', lista: [], seq: 0 } };
    A.tecla = function(ev){
      if (ev.key === 'Escape') { ev.stopPropagation(); ev.preventDefault(); if (!A.ocupado) fechar(); return; }
      if (p.contains(ev.target)) ev.stopPropagation(); // os atalhos do CRM não disparam aqui
    };
    document.addEventListener('keydown', A.tecla, true);
    function sair(){ if (!A.ocupado) fechar(); }
    x.onclick = sair; cancel.onclick = sair;
    p.addEventListener('click', function(ev){ if (ev.target === p) sair(); });
    document.body.appendChild(p); aberto = A;
    A.corpo = corpo; A.sub = sub; A.resumo = resumo; A.ir = ir; A.cancel = cancel;
    carregar(A);
  }

  function carregar(A, manter){
    api('GET', '/api/public/agendar/dados?conversa=' + A.id, A.id, A.conta).then(function(r){
      if (aberto !== A) return;
      if (!r.ok) { mostrarErro(A, (r.j && r.j.error) || 'Não consegui ler as listas da clínica agora. Tente de novo daqui a pouco.'); return; }
      A.d = r.j;
      var e = manter && A.e ? A.e : { nome: String(r.j.nome || ''), origem: r.j.origens.sugerida || '', tipo: r.j.tipoPadrao, dia: '', hora: '', valor: '', quem: r.j.quemAgendou || '', pag: '', obs: '', valorAuto: '' };
      e.existente = r.j.consulta || null;
      A.e = e;
      montar(A);
    }).catch(function(){ if (aberto === A) mostrarErro(A, 'Não consegui falar com o servidor. Confira a internet e tente de novo.'); });
  }
  function mostrarErro(A, msg){
    A.corpo.textContent = ''; A.sub.textContent = '';
    A.corpo.appendChild(el('p', 'aviso erro', msg)); A.ir.disabled = true; A.resumo.textContent = '';
  }

  function ehSessao(t){ return /^sess/i.test(String(t || '').normalize ? String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '') : String(t || '')); }
  function remarcando(A){ return !!(A.e.existente && !ehSessao(A.e.tipo)); }
  function pronto(A){ var e = A.e; return e.nome.trim().split(/\s+/).filter(function(x){ return x.length >= 2; }).length >= 2 && e.origem && e.tipo && e.dia && e.hora; }

  function desenharEstado(A){
    var e = A.e, p = A.p;
    var bs = p.querySelectorAll('.ops[data-g] button');
    for (var i = 0; i < bs.length; i++) bs[i].setAttribute('aria-pressed', String(e[bs[i].parentNode.getAttribute('data-g')] === bs[i].getAttribute('data-v')));
    if (A.feito) return;
    var r = A.resumo;
    if (A.ocupado) { r.className = 'resumo'; r.textContent = 'Marcando na agenda da clínica…'; A.ir.disabled = true; return; }
    if (pronto(A)) { r.className = 'resumo'; r.textContent = rotDia(e.dia, A.d.hoje) + ' às ' + e.hora + ' · ' + e.tipo + (e.valor ? ' · R$ ' + e.valor : ''); }
    else { r.className = 'resumo vazio'; r.textContent = e.nome.trim().split(/\s+/).length < 2 ? 'Falta o nome e o sobrenome' : !e.origem ? 'Escolha a origem' : !e.dia ? 'Escolha o dia' : 'Escolha o horário'; }
    A.ir.disabled = !pronto(A); A.ir.textContent = remarcando(A) ? 'Remarcar' : 'Agendar';
  }
  function pilulas(g, lista, rot, A){
    var d = el('div', 'ops'); d.setAttribute('data-g', g);
    lista.forEach(function(v){ var b = el('button', null, rot ? rot(v) : v); b.type = 'button'; b.setAttribute('data-v', v); d.appendChild(b); });
    return d;
  }
  function desenharHoras(A){
    var c = A.p.querySelector('[data-horas]'); if (!c) return; c.textContent = '';
    var h = A.horas;
    if (!h.dia) { c.appendChild(el('p', 'nota', 'Escolha o dia para ver os horários livres.')); return; }
    if (h.estado === 'carregando') { c.appendChild(el('p', 'nota', 'Lendo a agenda da clínica…')); return; }
    if (h.estado === 'erro') { c.appendChild(el('p', 'aviso erro', h.msg || 'Não consegui ler a agenda da clínica agora.')); var b = el('button', 'cancel', 'Tentar de novo'); b.type = 'button'; b.onclick = function(){ lerHoras(A, h.dia); }; c.appendChild(b); return; }
    if (!h.lista.length) { c.appendChild(el('p', 'nota', 'Sem horário livre neste dia. Escolha outro dia.')); return; }
    c.appendChild(pilulas('hora', h.lista, null, A)); desenharEstado(A);
  }
  function lerHoras(A, dia){
    var seq = ++A.horas.seq; A.horas.dia = dia; A.horas.estado = 'carregando'; A.horas.lista = []; desenharHoras(A);
    api('GET', '/api/public/agendar/horarios?conversa=' + A.id + '&dia=' + encodeURIComponent(dia), A.id, A.conta).then(function(r){
      if (aberto !== A || A.horas.seq !== seq) return;
      if (!r.ok) { A.horas.estado = 'erro'; A.horas.msg = (r.j && r.j.error) || ''; } else { A.horas.estado = 'ok'; A.horas.lista = r.j.horarios || []; if (A.e.hora && A.horas.lista.indexOf(A.e.hora) < 0) A.e.hora = ''; }
      desenharHoras(A); desenharEstado(A);
    }).catch(function(){ if (aberto === A && A.horas.seq === seq) { A.horas.estado = 'erro'; A.horas.msg = 'Não consegui falar com o servidor.'; desenharHoras(A); } });
  }

  function montar(A){
    var d = A.d, e = A.e, c = A.corpo; c.textContent = '';
    A.sub.textContent = (e.nome || 'Lead sem nome') + (d.telefone ? ' · ' + fone(d.telefone) : '');
    A.avisoTopo = el('div'); c.appendChild(A.avisoTopo);
    if (d.parecido) c.appendChild(el('p', 'aviso erro', d.parecido.aviso));
    if (d.consulta) {
      var av = el('p', 'aviso'); av.appendChild(document.createTextNode('Já tem consulta em '));
      av.appendChild(el('b', null, rotDia(d.consulta.dia, d.hoje) + ' às ' + d.consulta.hora)); av.appendChild(document.createTextNode('. Escolher outro horário remarca: a consulta de ' + dmy(d.consulta.dia) + ' será desmarcada na clínica.')); c.appendChild(av);
    }
    function campo(rotulo, input, larga){ var l = el('label', larga ? 'larga' : null), s = el('span', null, rotulo); l.appendChild(s); l.appendChild(input); return l; }
    function entrada(k, valor, ph, extra){ var i = el('input'); i.value = valor || ''; i.setAttribute('data-k', k); if (ph) i.placeholder = ph; if (extra) Object.keys(extra).forEach(function(n){ i.setAttribute(n, extra[n]); }); return i; }
    // Cadastro
    var s1 = el('div', 'sec'); s1.appendChild(el('h3', null, 'Cadastro')); var g1 = el('div', 'grade');
    g1.appendChild(campo('Nome e sobrenome', entrada('nome', e.nome, 'Nome completo'), true));
    var tel = entrada('tel', fone(d.telefone)); tel.readOnly = true; g1.appendChild(campo('Telefone (vem da conversa; para trocar, edite o contato)', tel));
    var og = el('div', 'larga'), rot = el('span', 'rot', 'Origem '); rot.appendChild(el('small', null, '· como o paciente chegou' + (d.origens.sugerida && e.origem === d.origens.sugerida ? (d.origens.porQue === 'anuncio' ? ' · marcada pelo anúncio' : d.origens.porQue === 'anterior' ? ' · a mesma da última vez' : ' · marcada pelo contato') : '')));
    og.appendChild(rot); og.appendChild(pilulas('origem', d.origens.pilulas, null, A));
    var ln = el('div', 'linha'), sel = el('select'); sel.setAttribute('data-k', 'origemLista'); sel.setAttribute('aria-label', 'Outra origem');
    var o0 = el('option', null, 'Outra origem…'); o0.value = ''; sel.appendChild(o0);
    d.origens.todas.forEach(function(n){ if (d.origens.pilulas.indexOf(n) >= 0) return; var o = el('option', null, n); o.value = n; if (n === e.origem) o.selected = true; sel.appendChild(o); });
    ln.appendChild(sel); og.appendChild(ln); g1.appendChild(og); s1.appendChild(g1); c.appendChild(s1);
    // Consulta
    var s2 = el('div', 'sec'); s2.appendChild(el('h3', null, 'Consulta')); s2.appendChild(pilulas('tipo', d.tipos, null, A));
    var h3 = el('h3', null, 'Dia'); h3.style.marginTop = '14px'; s2.appendChild(h3);
    s2.appendChild(pilulas('dia', d.dias, function(v){ return rotDia(v, d.hoje); }, A));
    var l2 = el('div', 'linha'), dt = el('input'); dt.type = 'date'; dt.min = d.hoje; dt.setAttribute('data-k', 'diaLivre'); dt.setAttribute('aria-label', 'Outra data'); l2.appendChild(dt); l2.appendChild(el('small', null, 'ou outra data')); s2.appendChild(l2);
    var h4 = el('h3', null, 'Horário livre'); h4.style.marginTop = '14px'; s2.appendChild(h4);
    var hs = el('div'); hs.setAttribute('data-horas', '1'); s2.appendChild(hs); c.appendChild(s2);
    // Pagamento
    var s3 = el('div', 'sec'); s3.appendChild(el('h3', null, 'Pagamento')); var g3 = el('div', 'grade');
    g3.appendChild(campo('Valor (R$)', entrada('valor', e.valor, d.valores ? String(d.valores.noDia) : '250,00', { inputmode: 'decimal' })));
    g3.appendChild(campo('Quem agendou', entrada('quem', e.quem)));
    var pg = el('div', 'larga'); pg.appendChild(pilulas('pag', PAG.map(function(x){ return x[0]; }), function(v){ for (var i = 0; i < PAG.length; i++) if (PAG[i][0] === v) return PAG[i][1]; return v; }, A)); g3.appendChild(pg);
    var ta = el('textarea'); ta.setAttribute('data-k', 'obs'); ta.value = e.obs || ''; ta.maxLength = 500; ta.placeholder = 'Só se tiver algo a avisar à central';
    g3.appendChild(campo('Recado para a central de agendamento, o GAC (opcional)', ta, true));
    s3.appendChild(g3); c.appendChild(s3);
    ligar(A); desenharHoras(A);
    if (e.dia) { if (A.horas.dia !== e.dia) lerHoras(A, e.dia); }
    desenharEstado(A);
    var alvo = e.nome ? c.querySelector('.ops[data-g="dia"] button') : c.querySelector('input[data-k="nome"]'); if (alvo) alvo.focus();
  }

  // os ouvintes entram UMA vez por cartão (o cartão é redesenhado depois de certas recusas, mas o #dd-ag é o mesmo): sempre leem o estado vivo em A.e
  function ligar(A){
    if (A.ligado) return; A.ligado = true;
    var p = A.p;
    p.addEventListener('input', function(ev){
      var e = A.e, k = ev.target.getAttribute && ev.target.getAttribute('data-k'); if (!k || A.feito) return;
      if (k === 'diaLivre') { if (ev.target.value) escolherDia(A, ev.target.value); return; }
      if (k === 'origemLista') { e.origem = ev.target.value; desenharEstado(A); return; }
      if (k === 'valor' || k === 'quem' || k === 'obs' || k === 'nome') { e[k] = ev.target.value; if (k === 'valor') e.valorAuto = ''; if (k === 'nome') A.sub.textContent = (e.nome.trim() || 'Lead sem nome') + (A.d.telefone ? ' · ' + fone(A.d.telefone) : ''); desenharEstado(A); }
    });
    p.addEventListener('click', function(ev){
      var e = A.e, b = ev.target.closest ? ev.target.closest('.ops[data-g] button') : null;
      if (b && !A.ocupado && !A.feito) {
        var g = b.parentNode.getAttribute('data-g'), v = b.getAttribute('data-v');
        if (g === 'dia') { escolherDia(A, v); return; }
        e[g] = (e[g] === v && (g === 'pag' || g === 'hora')) ? '' : v;
        if (g === 'origem') { var sl = p.querySelector('select[data-k="origemLista"]'); if (sl) sl.value = ''; }
        if (g === 'pag') sugerirValor(A);
        desenharEstado(A); return;
      }
      if (ev.target === A.ir && !A.ir.disabled) enviar(A);
    });
  }
  function escolherDia(A, dia){
    var e = A.e; e.dia = dia; e.hora = '';
    var dt = A.p.querySelector('input[data-k="diaLivre"]'); if (dt && A.d.dias.indexOf(dia) >= 0) dt.value = '';
    if (A.d.dias.indexOf(dia) < 0) { var bs = A.p.querySelectorAll('.ops[data-g="dia"] button'); for (var i = 0; i < bs.length; i++) bs[i].setAttribute('aria-pressed', 'false'); }
    lerHoras(A, dia); desenharEstado(A);
  }
  // o valor da forma de pagamento escolhida (das fontes da unidade), só se o campo está vazio ou ainda é o que EU sugeri
  function sugerirValor(A){
    var e = A.e, v = A.d.valores; if (!v || !e.pag) return;
    var novo = String(e.pag === 'no-dia' ? v.noDia : v.antecipado);
    if (!e.valor || e.valor === e.valorAuto) { e.valor = novo; e.valorAuto = novo; var i = A.p.querySelector('input[data-k="valor"]'); if (i) i.value = novo; }
  }

  function enviar(A){
    if (A.ocupado || A.feito || !pronto(A)) return;
    var e = A.e;
    A.ocupado = true; A.avisoTopo.textContent = ''; desenharEstado(A);
    var corpo = { conversa: A.id, nome: e.nome.trim(), origem: e.origem, tipo: e.tipo, dia: e.dia, hora: e.hora, valor: e.valor.trim() || null, quemAgendou: e.quem.trim() || null, pagamento: e.pag || null, observacao: e.obs.trim() || null, remarcarDe: remarcando(A) ? A.d.consulta.dia + 'T' + A.d.consulta.hora : null };
    api('POST', '/api/public/agendar', A.id, A.conta, corpo).then(function(r){
      if (aberto !== A) return;
      A.ocupado = false;
      if (r.ok && r.j && r.j.ok) { concluir(A, r.j); return; }
      var j = r.j || {}, msg = j.error || j.erro || 'Não consegui marcar agora. Confira a agenda da clínica antes de tentar de novo.';
      A.avisoTopo.textContent = ''; A.avisoTopo.appendChild(el('p', 'aviso erro', msg)); A.corpo.scrollTop = 0;
      // a clínica recusou: nada foi gravado no CRM. Horário ocupado: lê os livres de novo; a consulta de pé mudou: reabre os dados
      if (j.codigo === 'horario-ocupado' || j.codigo === 'horario-passou') { e.hora = ''; lerHoras(A, e.dia); }
      // a consulta de pé que a clínica tem (pode não ser a que o cartão mostrou): o cartão passa a oferecer «Remarcar» com ela
      if (j.codigo === 'nao-remarcavel') { A.d.consulta = null; e.existente = null; e.hora = ''; montar(A); A.avisoTopo.appendChild(el('p', 'aviso erro', msg)); A.corpo.scrollTop = 0; return; }
      if (j.codigo === 'consulta-mudou' || j.codigo === 'ja-tem-consulta') { A.d.consulta = j.existente || null; e.existente = A.d.consulta; e.hora = ''; montar(A); A.avisoTopo.appendChild(el('p', 'aviso erro', msg)); A.corpo.scrollTop = 0; return; }
      desenharEstado(A);
    }).catch(function(){
      if (aberto !== A) return;
      A.ocupado = false; A.avisoTopo.textContent = ''; A.avisoTopo.appendChild(el('p', 'aviso erro', 'Não consegui falar com o servidor. Confira a agenda da clínica antes de tentar de novo (se a consulta já estiver lá, clicar de novo só termina o cartão: não marca duas vezes).'));
      desenharEstado(A);
    });
  }
  function concluir(A, j){
    A.feito = true; A.ocupado = false;
    var colocou = false; try { colocou = escreverNoCampo(j.confirmacao || ''); } catch (e) { colocou = false; }
    A.avisoTopo.textContent = '';
    var okTxt = j.jaEstava ? 'Esta consulta já estava marcada na clínica: o cartão foi atualizado.' : (j.remarcou ? 'Consulta remarcada na clínica e no cartão.' : 'Consulta marcada na clínica e no cartão.') + (j.cadastrouPaciente ? ' O paciente foi cadastrado na clínica.' : '');
    A.avisoTopo.appendChild(el('p', 'aviso ok', okTxt + (colocou ? ' A mensagem de confirmação está na caixa de texto: revise e envie.' : ' Copie a mensagem de confirmação abaixo.')));
    (j.avisos || []).forEach(function(t){ A.avisoTopo.appendChild(el('p', 'aviso', t)); });
    if (!colocou && j.confirmacao) {
      var cp = el('div', 'copia'), ta = el('textarea'); ta.readOnly = true; ta.value = j.confirmacao; cp.appendChild(ta);
      var bt = el('button', null, 'Copiar mensagem'); bt.type = 'button';
      bt.onclick = function(){ ta.select(); try { document.execCommand('copy'); bt.textContent = 'Copiada ✓'; } catch (e2) { bt.textContent = 'Selecione e copie'; } };
      cp.appendChild(bt); A.avisoTopo.appendChild(cp);
    }
    A.corpo.className = 'corpo feito'; A.resumo.className = 'resumo ok'; A.resumo.textContent = rotDia(j.consulta.dia, A.d.hoje) + ' às ' + j.consulta.hora + ' · ' + j.consulta.tipo;
    A.ir.disabled = false; A.ir.textContent = 'Fechar'; A.ir.onclick = function(){ fechar(); }; A.cancel.style.display = 'none'; A.corpo.scrollTop = 0;
  }

  // ── o botão 📅 na caixa de texto ──
  function achar(){
    var ap = document.querySelector('.reply-box [data-ap-resp]'); if (ap) return { depois: ap };
    var lw = document.querySelector('.reply-box .left-wrap'); return lw ? { fim: lw } : null;
  }
  function tirarBotao(){ var b = document.querySelector('[' + BT + ']'); if (b) b.remove(); }
  function garantirBotao(){
    var a = achar(); if (!a) { tirarBotao(); return; }
    var b = document.querySelector('[' + BT + ']');
    if (b && (a.depois ? b.previousElementSibling === a.depois : b.parentNode === a.fim)) return;
    tirarBotao();
    var modelo = a.depois || (a.fim && a.fim.querySelector('button'));
    b = document.createElement('button'); b.type = 'button'; b.className = modelo ? modelo.className : ''; b.setAttribute(BT, ''); b.title = 'Cadastrar e agendar'; b.setAttribute('aria-label', 'Cadastrar e agendar');
    b.appendChild(icoCalendario());
    b.addEventListener('click', function(ev){ ev.preventDefault(); ev.stopPropagation(); abrir(); });
    if (a.depois) a.depois.after(b); else a.fim.appendChild(b);
  }

  // ── a passada: pergunta ao servidor (uma vez por conversa) se esta unidade tem a chave ligada ──
  function ler(id, conta){
    est.buscando = true;
    api('GET', '/api/public/agendar/estado?conversa=' + id, id, conta).then(function(r){
      if (est.chave !== conta + '/' + id) return;
      if (!r.ok) throw new Error('estado ' + r.status);
      est.pronto = true; est.ligado = !!(r.j && r.j.ligado);
    }).catch(function(){ if (est.chave === conta + '/' + id) est.retry = Date.now() + 120000; }).then(function(){ est.buscando = false; agendar(); });
  }
  function passar(){
    espera = null;
    var id = /\/app\/accounts\//.test(location.pathname) ? conversaDaUrl() : null, conta = contaDaUrl(), s = sessao();
    if (!id || !conta || !s) { tirarBotao(); if (aberto) fechar(); return; }
    var chave = conta + '/' + id;
    if (est.chave !== chave) { est.chave = chave; est.pronto = false; est.ligado = false; est.retry = 0; tirarBotao(); if (aberto) fechar(); }
    if (!est.pronto && !est.buscando && document.visibilityState === 'visible' && Date.now() >= est.retry) ler(id, conta);
    if (est.pronto && est.ligado) { garantirEstilo(); garantirBotao(); } else tirarBotao();
  }
  // freio: no máximo uma passada a cada 400 ms, por mais que o Chatwoot mexa na tela
  function agendar(){ if (!espera) espera = setTimeout(passar, 400); }
  new MutationObserver(function(ms){
    for (var i = 0; i < ms.length; i++) { var t = ms[i].target; if (!(t.closest && t.closest('#dd-ag'))) { agendar(); return; } }
  }).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('visibilitychange', agendar);
  setInterval(agendar, 30000);
  agendar();
})();`;

/** O JavaScript do «Cadastrar e agendar», pronto para ir no `menu.js`. `agente` = a origem do servidor, já em JSON. Vazio quando nenhuma unidade tem a chave (`ligada` falso): sem chave, nada aparece. */
export function cadastrarAgendarJs(agente: string, ligada: boolean): string {
  if (!ligada) return '';
  return AGENDAR_JS.split('__AGENTE__').join(agente).split('__FONTE__').join(JSON.stringify(CAMINHO_DA_FONTE_ABSOLUTO(agente))).split('__CSS__').join(JSON.stringify(CSS.trim()));
}

/** O endereço da fonte no nosso servidor (a origem vem em JSON, como no resto do `menu.js`). */
function CAMINHO_DA_FONTE_ABSOLUTO(agenteJson: string): string {
  let origem = '';
  try {
    origem = String(JSON.parse(agenteJson));
  } catch {
    origem = '';
  }
  return `${origem.replace(/\/+$/, '')}${CAMINHO_DA_FONTE}`;
}
