/**
 * Tela de login nova do CRM Atende (Chatwoot), pedido do João em 11/12/2026: «pode subir pra prod» depois da prévia ao vivo.
 *
 * O que aparece SÓ em `/app/login` (só visual; este script nunca envia nada a ninguém):
 *  - palco igual à referência: círculo e triângulos azuis arredondados que flutuam, cartão branco à esquerda, triângulo grande à direita
 *    com o selo do logo e «Faça o Login em nossa Plataforma», faixa azul embaixo (azul do logo: #0086f7); no celular, sem palco;
 *  - textos em português do Brasil («Bem-vindo ao LOGIN», «Esqueci minha senha»);
 *  - «Lembrar meu e-mail neste computador»: o localStorage guarda SÓ o e-mail, e só com a caixinha marcada. A SENHA NUNCA é lida nem guardada;
 *  - «Problema para entrar? Fale com o suporte» → o WhatsApp comercial da Doutor Digital, com o texto pronto;
 *  - uma IA (robozinho nas cores do logo, SEM nome) espia por cima do cartão e fala num balão: os olhos seguem o e-mail, tapa os olhos na senha,
 *    espia se a senha ficar à mostra, comenta o «Esqueci» e o suporte, comemora o envio e fica triste SÓ quando o Chatwoot marca o erro no cartão
 *    (classe `animate-wiggle`, ligada por `loginApi.hasErrored`): login certo em internet lenta não vira «senha errada».
 *
 * O Chatwoot é uma SPA: depois do login a rota vira `/app/accounts/…` SEM recarregar a página. Por isso o bloco tem um vigia permanente e BARATO
 * (um MutationObserver que só compara o endereço) e, ao sair de `/app/login`, DESMONTA tudo: o atributo `data-dd-login` do <html>, o <style>, o <link>
 * da fonte, os nós criados, os ouvintes do documento, os timers e o texto do link «Esqueceu-se da sua senha?». Ao voltar (sair da conta), monta de novo.
 *
 * Regras que isto cumpre (testadas):
 *  - TODO seletor do CSS começa em `html[data-dd-login]`: sem o atributo nada muda; ele só existe em `/app/login` (e só depois de achar `main > section.bg-white > form`);
 *  - não troca nem move nó que o Vue controla: só CSS, nós NOVOS e o texto do link (no próprio nó de texto, que o Vue continua dono);
 *  - os ouvintes só LÊEM (e-mail, nome e tipo dos campos); a senha nunca tem o `.value` lido;
 *  - respeita `prefers-reduced-motion`; no celular (≤ 760 px ou retrato) o cartão fica no meio, sem palco.
 *  - o cartão é SEMPRE claro (`background:#fff!important`, `color-scheme:light`): com o sistema no tema escuro o Chatwoot põe `dark` no <html> e o
 *    cartão ficava escuro com o nosso texto escuro em cima (ilegível; sênior, PR #770).
 *
 * Fonte: «Baloo 2» e «Hind» vêm do Google Fonts SÓ nesta tela (se não carregar, entram as fontes do sistema).
 * Chave: `CHATWOOT_TELA_LOGIN=0` tira o bloco do `menu.js` (vale em até 5 min, o cache do navegador). Padrão: ligado (vale para todas as clínicas: o login é um só).
 * Bloco INDEPENDENTE dentro do `menu.js` (`;try{ … }catch(e){}`): se falhar ao executar, o menu, a assistente e o guia seguem.
 */

/** WhatsApp comercial da Doutor Digital (já divulgado ao público; permitido em `.github/dado-pessoal-permitidos.txt`). */
export const NUMERO_SUPORTE_LOGIN = '556391039464';
export const TEXTO_SUPORTE_LOGIN = 'Olá! Estou com problema para entrar no Doutor Digital Atende.';
export const LINK_SUPORTE_LOGIN = `https://wa.me/${NUMERO_SUPORTE_LOGIN}?text=${encodeURIComponent(TEXTO_SUPORTE_LOGIN)}`;
/** O azul do logo da Doutor Digital. */
export const AZUL_LOGIN = '#0086f7';
export const FONTE_LOGIN = 'https://fonts.googleapis.com/css2?family=Baloo+2:wght@600;700;800&family=Hind:wght@400;500;600&display=swap';

export const telaLoginLigada = (env: NodeJS.ProcessEnv = process.env): boolean => String(env.CHATWOOT_TELA_LOGIN ?? '').trim() !== '0';

const L = 'html[data-dd-login]';
const ICONE_USUARIO = encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='#555'><circle cx='12' cy='8' r='4'/><path d='M4 20c.6-3.6 3.9-6 8-6s7.4 2.4 8 6z'/></svg>");

/**
 * O CSS inteiro. UMA REGRA POR LINHA (o teste confere regra por regra): nada de seletor fora de `html[data-dd-login]`.
 * 1 «px da referência» (a arte tem 800×570) = --u. O palco guarda a proporção da arte e cabe na tela.
 */
export const CSS_TELA_LOGIN = `
${L}{--u:calc(min(100vw,140.35vh)/800);--azul:${AZUL_LOGIN};--azul-esc:#006fd0;--amarelo:#ffb500}
${L} body,${L} #app>div{background:#fff!important}
${L} #app *{font-family:"Hind","Segoe UI",Helvetica,Arial,sans-serif!important}
${L} main{position:relative!important;width:min(100vw,140.35vh)!important;height:min(71.25vw,100vh)!important;min-height:0!important;margin:calc((100vh - min(71.25vw,100vh))/2) auto 0!important;padding:0!important;background:transparent!important;display:block!important}
${L} main > section:not(.bg-white):has(> img){display:none!important}
${L} .dd-formas{position:fixed;left:calc((100vw - min(100vw,140.35vh))/2);top:calc((100vh - min(71.25vw,100vh))/2);width:min(100vw,140.35vh);height:min(71.25vw,100vh);overflow:visible;pointer-events:none;z-index:0}
${L} .dd-formas .f{fill:var(--azul);filter:drop-shadow(0 0 calc(var(--u)*6) rgba(0,119,242,.45));transform-box:fill-box;transform-origin:center}
${L} .dd-formas .circ{animation:dd-entra .9s cubic-bezier(.2,.8,.2,1) both,dd-boia1 9s ease-in-out 1s infinite}
${L} .dd-formas .tri-baixo{animation:dd-entra .9s cubic-bezier(.2,.8,.2,1) .15s both,dd-boia2 11s ease-in-out 1.2s infinite}
${L} .dd-formas .tri-dir{animation:dd-entra 1s cubic-bezier(.2,.8,.2,1) .3s both,dd-boia3 10s ease-in-out 1.4s infinite}
${L} .dd-formas text{fill:#fff;font-family:"Baloo 2","Segoe UI",sans-serif!important;font-weight:700;text-anchor:middle;animation:dd-sobe .8s ease .8s both}
${L} .dd-formas .selo{filter:drop-shadow(0 calc(var(--u)*2) calc(var(--u)*4) rgba(0,40,90,.25));animation:dd-sobe .8s ease .7s both}
${L} .dd-faixa{position:fixed;left:0;right:0;bottom:0;height:calc(min(71.25vw,100vh)*.0965);background:var(--azul);z-index:0;animation:dd-faixa .8s ease .2s both}
@keyframes dd-entra{from{opacity:0;transform:scale(.6)}to{opacity:1;transform:none}}
@keyframes dd-boia1{0%,100%{transform:translate(0,0)}50%{transform:translate(calc(var(--u)*6),calc(var(--u)*8))}}
@keyframes dd-boia2{0%,100%{transform:translate(0,0) rotate(0)}50%{transform:translate(calc(var(--u)*-5),calc(var(--u)*-7)) rotate(-4deg)}}
@keyframes dd-boia3{0%,100%{transform:translate(0,0) rotate(0)}50%{transform:translate(calc(var(--u)*-4),calc(var(--u)*7)) rotate(3deg)}}
@keyframes dd-sobe{from{opacity:0;transform:translateY(calc(var(--u)*6))}to{opacity:1;transform:none}}
@keyframes dd-faixa{from{transform:translateY(100%)}to{transform:none}}
@keyframes dd-cartao{from{opacity:0;transform:translateY(calc(var(--u)*14))}to{opacity:1;transform:none}}
${L} main > section.bg-white{position:absolute!important;z-index:1;left:16%!important;top:16.7%!important;width:35.9%!important;min-height:59.3%;margin:0!important;max-width:none!important;border-radius:calc(var(--u)*4)!important;box-shadow:0 calc(var(--u)*2) calc(var(--u)*14) rgba(16,42,84,.16)!important;padding:calc(var(--u)*44) calc(var(--u)*24) calc(var(--u)*18)!important;display:flex!important;flex-direction:column;justify-content:center;overflow:visible!important;animation:dd-cartao .8s cubic-bezier(.2,.8,.2,1) .25s both;border:0!important;outline:none!important;background:#fff!important;color:#333!important;color-scheme:light}
${L} main > section.bg-white > div{padding:0!important}
${L} .dd-login-cabeca{text-align:center}
${L} .dd-ia{position:absolute;left:50%;top:0;width:max(104px,calc(var(--u)*70));transform:translate(-50%,-60%);z-index:3;pointer-events:none}
${L} .dd-ia svg{width:100%;height:auto;display:block;overflow:visible;animation:dd-ia-boia 3.2s ease-in-out infinite}
${L} .dd-ia .antena{animation:dd-ia-pulsa 1.6s ease-in-out infinite;transform-box:fill-box;transform-origin:center}
${L} .dd-ia .olhos{transition:transform .18s ease-out}
${L} .dd-ia .olhos-abertos{transform-box:fill-box;transform-origin:center;transition:transform .09s}
${L} .dd-ia.pisca .olhos-abertos{transform:scaleY(.12)}
${L} .dd-ia .olhos-felizes,${L} .dd-ia .boca-triste,${L} .dd-ia .boca-o{opacity:0}
${L} .dd-ia.feliz .olhos-abertos,${L} .dd-ia.feliz .boca{opacity:0}
${L} .dd-ia.feliz .olhos-felizes{opacity:1}
${L} .dd-ia.feliz .boca-o{opacity:1}
${L} .dd-ia.triste .boca{opacity:0}
${L} .dd-ia.triste .boca-triste{opacity:1}
${L} .dd-ia.triste .olhos{transform:translate(0,3px)!important}
${L} .dd-ia .mao{transition:transform .45s cubic-bezier(.3,1.4,.5,1),opacity .25s;opacity:0}
${L} .dd-ia .mao-e{transform:translate(-8px,46px)}
${L} .dd-ia .mao-d{transform:translate(8px,46px)}
${L} .dd-ia.tapa .mao{opacity:1}
${L} .dd-ia.tapa .mao-e{transform:translate(16px,-2px)}
${L} .dd-ia.tapa .mao-d{transform:translate(-16px,-2px)}
${L} .dd-ia.tapa.espia .mao-d{transform:translate(-10px,16px)}
${L} .dd-ia-balao{position:absolute;left:calc(100% + 6px);top:4%;min-width:150px;max-width:230px;width:max-content;background:#fff;color:#333;border-radius:14px 14px 14px 4px;padding:9px 13px;font-size:max(13px,calc(var(--u)*7.4));line-height:1.35;box-shadow:0 4px 18px rgba(16,42,84,.16);transform-origin:0 100%;transition:transform .25s cubic-bezier(.3,1.4,.5,1),opacity .2s}
${L} .dd-ia-balao.some{transform:scale(.6);opacity:0}
${L} .dd-ia-balao .pontos{display:inline-flex;gap:4px;padding:3px 0}
${L} .dd-ia-balao .pontos i{width:6px;height:6px;border-radius:50%;background:#9aa7b4;animation:dd-pula 1s infinite}
${L} .dd-ia-balao .pontos i:nth-child(2){animation-delay:.15s}
${L} .dd-ia-balao .pontos i:nth-child(3){animation-delay:.3s}
@keyframes dd-ia-boia{0%,100%{transform:translateY(0)}50%{transform:translateY(-4px)}}
@keyframes dd-ia-pulsa{0%,100%{opacity:1}50%{opacity:.45}}
@keyframes dd-pula{0%,60%,100%{transform:translateY(0);opacity:.5}30%{transform:translateY(-3px);opacity:1}}
${L} .dd-login-cabeca h1{font-family:"Baloo 2","Segoe UI",sans-serif!important;font-weight:700;font-size:max(18px,calc(var(--u)*15));color:#4a4a4a;margin:0;line-height:1.1}
${L} .dd-login-cabeca h1 b{color:var(--azul);font-weight:800}
${L} .dd-login-cabeca p{font-size:max(12px,calc(var(--u)*7.6));color:#6b6b6b;margin:calc(var(--u)*18) 0 calc(var(--u)*16)}
${L} main form{display:flex;flex-direction:column;align-items:center;gap:calc(var(--u)*14)!important}
${L} main form > *{margin-top:0!important}
${L} main form > div.space-y-1{width:69%}
${L} main form label{font-size:max(12px,calc(var(--u)*7.4))!important;font-weight:500!important;color:#333!important;line-height:1.3!important}
${L} main form a.text-link{color:var(--azul)!important;font-size:max(11px,calc(var(--u)*6.6))!important;font-weight:500!important}
${L} main form input:not([type=checkbox]){background:transparent!important;border:0!important;border-bottom:1px solid #c4c4c4!important;border-radius:0!important;box-shadow:none!important;height:max(32px,calc(var(--u)*20))!important;padding:0 calc(var(--u)*20) 0 0!important;font-size:max(13px,calc(var(--u)*7.6))!important;color:#333!important;outline:none!important;transition:border-color .2s}
${L} main form input:not([type=checkbox])::placeholder{color:#9a9a9a!important}
${L} main form input:not([type=checkbox]):focus{border-bottom:2px solid var(--azul)!important}
${L} main form input[name=email_address]{background:url("data:image/svg+xml,${ICONE_USUARIO}") no-repeat right 2px center/max(15px,calc(var(--u)*9))!important}
${L} main form button.absolute{color:#555!important}
${L} main form input:-webkit-autofill{-webkit-box-shadow:0 0 0 1000px #fff inset!important;-webkit-text-fill-color:#333!important}
${L} main form > button{width:83%!important;background:var(--azul)!important;color:#fff!important;height:max(38px,calc(var(--u)*25))!important;border-radius:calc(var(--u)*2.5)!important;border:0!important;justify-content:center!important;font-size:max(12px,calc(var(--u)*7.2))!important;font-weight:600!important;text-transform:uppercase;letter-spacing:.04em;box-shadow:0 calc(var(--u)*2) calc(var(--u)*6) rgba(0,119,242,.3)!important;transition:background .15s,transform .1s,box-shadow .15s;margin-top:calc(var(--u)*10)!important}
${L} main form > button:hover{background:var(--azul-esc)!important;box-shadow:0 calc(var(--u)*3) calc(var(--u)*10) rgba(0,119,242,.4)!important}
${L} main form > button:active{transform:translateY(1px)}
${L} main form > button:focus-visible{outline:3px solid rgba(0,119,242,.35)!important;outline-offset:2px!important}
${L} .dd-lembrar{width:69%;display:flex;align-items:center;gap:8px;font-size:max(12px,calc(var(--u)*6.8));color:#555;cursor:pointer;user-select:none}
${L} .dd-lembrar input{width:15px;height:15px;accent-color:var(--azul);cursor:pointer;margin:0}
${L} .dd-login-ajuda{text-align:center;margin-top:calc(var(--u)*12);font-size:max(12px,calc(var(--u)*6.8))}
${L} .dd-login-ajuda a{color:var(--azul);font-weight:500;text-decoration:none}
${L} .dd-login-ajuda a:hover{text-decoration:underline}
@media (max-width:760px),(max-aspect-ratio:1/1){
${L}{--u:calc(min(100vw,480px)/290)}
${L} .dd-ia-balao{left:50%;top:auto;bottom:calc(100% + 2px);translate:-50% 0;max-width:min(230px,calc(100vw - 32px));border-radius:14px;transform-origin:50% 100%}
${L} main{width:100%!important;height:auto!important;min-height:100vh!important;margin:0!important;padding:max(16vh,150px) 16px 18vh!important}
${L} .dd-formas{left:0;top:0;width:100vw;height:71.25vw}
${L} .dd-formas .tri-dir,${L} .dd-formas text,${L} .dd-formas .selo{display:none}
${L} main > section.bg-white{position:relative!important;left:auto!important;top:auto!important;width:100%!important;max-width:420px!important;margin:0 auto!important;min-height:0}
${L} .dd-faixa{height:56px}
}
@media (prefers-reduced-motion:reduce){
${L} .dd-ia svg,${L} .dd-ia .antena,${L} .dd-ia-balao .pontos i{animation:none!important}
${L} .dd-ia *{transition:none!important}
${L} .dd-formas *,${L} .dd-faixa,${L} main > section.bg-white{animation:none!important}
}
`.trim();

// String.raw: o que está aqui é o JavaScript que o navegador recebe. Sem crases nem «${» aqui dentro (o CSS e os textos entram pelos marcadores __X__).
const TELA_LOGIN_JS = String.raw`(function(){
  if (window.top !== window || window.__ddTelaLogin) return; window.__ddTelaLogin = 1;
  var CSS = __CSS__, FONTE = __FONTE__, SUPORTE = __SUPORTE__, AZUL = __AZUL__;
  var ATRIBUTO = 'data-dd-login', CHAVE = 'dd-login-email', CHAVE_OFF = 'dd-login-email-off', NOVO_TEXTO = 'Esqueci minha senha';
  var NS = 'http://www.w3.org/2000/svg';
  var FALAS = {
    oi: 'Oi! 👋 Que bom te ver por aqui. Vamos entrar?',
    email: 'Qual é o seu e-mail?',
    emailOk: 'Perfeito! Agora é só a senha 😉',
    senha: 'Pode digitar, prometo que não tô olhando 🙈',
    espia: 'Ops… espiei só um pouquinho 👀',
    esqueci: 'Esqueceu? Tranquilo, clica aqui que a gente resolve.',
    entrando: 'Entrando… ✨',
    erro: 'Hmm, o e-mail ou a senha não bateram. Tenta de novo?',
    ajuda: 'Travou? Chama o suporte aqui embaixo 💬'
  };
  var IA_SVG = '<svg viewBox="0 0 120 120" aria-hidden="true">'
    + '<line x1="60" y1="21" x2="60" y2="10" stroke="' + AZUL + '" stroke-width="4" stroke-linecap="round"/>'
    + '<circle class="antena" cx="60" cy="8" r="5.5" fill="#ffb500"/>'
    + '<rect x="5" y="47" width="11" height="24" rx="5.5" fill="#006fd0"/><rect x="104" y="47" width="11" height="24" rx="5.5" fill="#006fd0"/>'
    + '<rect x="13" y="19" width="94" height="80" rx="28" fill="' + AZUL + '"/>'
    + '<rect x="13" y="19" width="94" height="40" rx="28" fill="#fff" opacity=".08"/>'
    + '<rect x="25" y="33" width="70" height="50" rx="18" fill="#0b2545"/>'
    + '<g class="olhos"><g class="olhos-abertos"><ellipse cx="46" cy="56" rx="6.5" ry="8.5" fill="#7fe0ff"/><ellipse cx="74" cy="56" rx="6.5" ry="8.5" fill="#7fe0ff"/>'
    + '<circle cx="48" cy="53" r="2" fill="#fff"/><circle cx="76" cy="53" r="2" fill="#fff"/></g>'
    + '<g class="olhos-felizes" fill="none" stroke="#7fe0ff" stroke-width="4" stroke-linecap="round"><path d="M39 58q7-9 14 0"/><path d="M67 58q7-9 14 0"/></g></g>'
    + '<path class="boca" d="M52 71q8 6 16 0" fill="none" stroke="#7fe0ff" stroke-width="3" stroke-linecap="round"/>'
    + '<path class="boca-triste" d="M52 74q8-6 16 0" fill="none" stroke="#7fe0ff" stroke-width="3" stroke-linecap="round"/>'
    + '<ellipse class="boca-o" cx="60" cy="72" rx="6" ry="4.5" fill="#7fe0ff"/>'
    + '<circle cx="33" cy="72" r="3.5" fill="#ffb500" opacity=".55"/><circle cx="87" cy="72" r="3.5" fill="#ffb500" opacity=".55"/>'
    + '<g class="mao mao-e"><ellipse cx="30" cy="58" rx="17" ry="15" fill="' + AZUL + '" stroke="#fff" stroke-width="2.5"/><path d="M23 45v7M30 43.5v8M37 45v7" stroke="#fff" stroke-opacity=".7" stroke-width="2" stroke-linecap="round"/></g>'
    + '<g class="mao mao-d"><ellipse cx="90" cy="58" rx="17" ry="15" fill="' + AZUL + '" stroke="#fff" stroke-width="2.5"/><path d="M83 45v7M90 43.5v8M97 45v7" stroke="#fff" stroke-opacity=".7" stroke-width="2" stroke-linecap="round"/></g>'
    + '</svg>';
  // triângulos arredondados = polígono com contorno grosso e cantos redondos (o logo entra depois, pelo DOM: o endereço dele nunca vira texto de HTML)
  var FORMAS_SVG = '<circle class="f circ" cx="90" cy="58" r="112"/>'
    + '<polygon class="f tri-baixo" points="122,402 236,376 214,468" stroke="' + AZUL + '" stroke-width="74" stroke-linejoin="round"/>'
    + '<g class="f tri-dir"><polygon points="502,192 698,112 652,316" stroke="' + AZUL + '" stroke-width="84" stroke-linejoin="round"/></g>'
    + '<g class="selo"><circle cx="610" cy="166" r="27" fill="#fff"/></g>'
    + '<text x="610" y="222" font-size="12.5">Faça o Login em nossa</text><text x="610" y="242" font-size="17">Plataforma</text>';

  var estado = null; // só existe enquanto a tela de login está montada

  function naLogin(){ return /^\/app\/login\/?$/.test(location.pathname); }
  function em(ms, f){
    var e = estado; if (!e) return 0;
    var t = setTimeout(function(){ var i = e.timers.indexOf(t); if (i >= 0) e.timers.splice(i, 1); if (estado === e) f(); }, ms);
    e.timers.push(t); return t;
  }
  function ouvir(ev, f){ document.addEventListener(ev, f, true); estado.ouvintes.push([ev, f]); }
  function novo(pai, antes, tag, classe){ var n = document.createElement(tag); n.className = classe; if (antes) pai.insertBefore(n, antes); else pai.appendChild(n); estado.criados.push(n); return n; }
  function filho(pai, tag){ var c = pai.children || []; for (var i = 0; i < c.length; i++) if (c[i].tagName === tag) return c[i]; return null; }
  function campos(form){
    var todos = form.querySelectorAll('input'), r = { email: null, senha: null };
    for (var i = 0; i < todos.length; i++) {
      var c = todos[i];
      if (c.type === 'checkbox') continue;
      if (c.type === 'email' || c.name === 'email_address' || c.name === 'email') { if (!r.email) r.email = c; }
      else if (!r.senha) r.senha = c;
    }
    return r;
  }
  var emailValido = function(v){ return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v || '').replace(/^\s+|\s+$/g, '')); };

  // ---------- a IA do login (sem nome) ----------
  function falar(chave){
    var e = estado; if (!e || !e.balao || e.ultimaFala === chave) return;
    e.ultimaFala = chave;
    var texto = FALAS[chave], balao = e.balao;
    if (e.parado) { balao.textContent = texto; balao.classList.remove('some'); return; }
    balao.classList.add('some');
    em(140, function(){
      if (e.ultimaFala !== chave) return;
      balao.innerHTML = '<span class="pontos"><i></i><i></i><i></i></span>';
      balao.classList.remove('some');
      em(520, function(){ if (e.ultimaFala === chave) balao.textContent = texto; });
    });
  }
  function humor(h){ var ia = estado && estado.ia; if (!ia) return; ia.classList.remove('feliz', 'triste'); if (h) ia.classList.add(h); }
  function olhar(x, y){ var o = estado && estado.ia && estado.ia.querySelector('.olhos'); if (o) o.style.transform = 'translate(' + x + 'px,' + y + 'px)'; }
  function tapar(sim){ var ia = estado && estado.ia; if (!ia) return; if (sim) ia.classList.add('tapa'); else { ia.classList.remove('tapa'); ia.classList.remove('espia'); } }
  function piscar(){
    if (!estado || estado.parado) return;
    estado.piscando = true;
    em(2600 + Math.random() * 2600, function(){
      var ia = estado.ia;
      if (ia && !ia.classList.contains('tapa') && !ia.classList.contains('feliz')) { ia.classList.add('pisca'); em(130, function(){ if (estado.ia) estado.ia.classList.remove('pisca'); }); }
      piscar();
    });
  }
  function seguirEmail(inp){ var r = Math.min(1, String(inp.value || '').length / 26); olhar(-6 + 12 * r, 5); }

  // ---------- ouvintes (só LEEM; a senha nunca tem o valor lido) ----------
  function dentroDoForm(t){ return !!(t && t.closest && t.closest('main form')); }
  function ehEmail(t){ return t.type === 'email' || t.name === 'email_address' || t.name === 'email'; }
  function ehSenha(t){ return t.type === 'password' || t.name === 'password'; }
  function aoFocar(ev){
    var t = ev.target; if (!dentroDoForm(t)) return;
    if (ehEmail(t)) { tapar(false); humor(null); seguirEmail(t); falar(emailValido(t.value) ? 'emailOk' : 'email'); }
    else if (ehSenha(t)) { olhar(0, 0); humor(null); tapar(true); falar('senha'); }
  }
  function aoSair(ev){
    if (!dentroDoForm(ev.target)) return;
    em(60, function(){
      var ativo = document.activeElement;
      if (ativo && ativo.tagName === 'INPUT' && dentroDoForm(ativo)) return;
      tapar(false); olhar(0, 0);
    });
  }
  function aoDigitar(ev){
    var t = ev.target; if (!dentroDoForm(t)) return;
    if (ehEmail(t)) { seguirEmail(t); if (emailValido(t.value)) { falar('emailOk'); humor('feliz'); em(900, function(){ humor(null); }); } else falar('email'); }
    else if (ehSenha(t) && estado.ultimaFala === 'erro') { humor(null); falar('senha'); }
  }
  function aoClicar(ev){
    var t = ev.target;
    if (!t || !t.closest || !t.closest('main form button.absolute') || !estado.ia) return;
    em(30, function(){
      var form = document.querySelector('main form'), c = form && campos(form);
      // só o TIPO do campo (password ou text) diz se a senha está à mostra; o valor dela não é lido
      if (c && c.senha && c.senha.type === 'text') { tapar(true); estado.ia.classList.add('espia'); falar('espia'); }
      else { estado.ia.classList.remove('espia'); falar('senha'); }
    });
  }
  function aoPassar(ev){
    var t = ev.target; if (!t || !t.closest) return;
    if (t.closest('main form a.text-link')) falar('esqueci');
    else if (t.closest('.dd-login-ajuda')) falar('ajuda');
  }
  function aoEnviar(ev){
    var form = ev.target && ev.target.closest && ev.target.closest('main form'); if (!form || !estado) return;
    // lembrar o e-mail: SÓ o e-mail, e só com a caixinha marcada; nada da senha passa por aqui
    try {
      var caixa = form.querySelector('.dd-lembrar input'), email = campos(form).email;
      if (caixa && caixa.checked && email && emailValido(email.value)) { localStorage.setItem(CHAVE, String(email.value).replace(/^\s+|\s+$/g, '')); localStorage.removeItem(CHAVE_OFF); }
      else if (caixa && !caixa.checked) { localStorage.removeItem(CHAVE); localStorage.setItem(CHAVE_OFF, '1'); }
    } catch (e) {}
    tapar(false); olhar(0, -2); humor('feliz'); falar('entrando');
    // a detecção de erro lê o SINAL do próprio Chatwoot: o cartão ganha «animate-wiggle» só quando «loginApi.hasErrored» liga (senha errada, conta
    // travada). Tempo NÃO decide: no login CERTO o Chatwoot manda a página para o painel e libera o botão, mas a rota segue em /app/login até o painel
    // carregar; com internet lenta, «3,5 s e ainda no login» acusava senha errada num login que deu certo (sênior, PR #770). Confere a cada 0,6 s por
    // até ~12 s; sem o sinal, não diz nada. O desmonte cancela tudo.
    clearTimeout(estado.esperaErro);
    estado.esperaErro = em(600, function(){ conferirErro(0); });
  }
  function conferirErro(tentativa){
    var form = naLogin() && document.querySelector('main form'), c = form && campos(form), cartao = form && form.closest && form.closest('section.bg-white');
    if (!form || !c.email || !c.senha) return; // a tela mudou (outro passo, outra rota): não é senha errada
    if (cartao && cartao.classList && cartao.classList.contains('animate-wiggle')) { humor('triste'); falar('erro'); return; }
    if (tentativa < 20) estado.esperaErro = em(600, function(){ conferirErro(tentativa + 1); });
  }

  // ---------- montar / desmontar ----------
  function iniciar(){
    var raiz = document.documentElement;
    estado = { criados: [], timers: [], ouvintes: [], css: null, fonte: null, ia: null, balao: null, ultimaFala: '', esperaErro: 0, link: null, preencheu: false, piscando: false, parado: false };
    estado.parado = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
    raiz.setAttribute(ATRIBUTO, '');
    var fonte = document.createElement('link'); fonte.rel = 'stylesheet'; fonte.href = FONTE; document.head.appendChild(fonte); estado.fonte = fonte;
    var css = document.createElement('style'); css.setAttribute('data-dd-login-css', '1'); css.textContent = CSS; document.head.appendChild(css); estado.css = css;
    ouvir('focusin', aoFocar); ouvir('focusout', aoSair); ouvir('input', aoDigitar); ouvir('click', aoClicar); ouvir('mouseover', aoPassar); ouvir('submit', aoEnviar);
  }
  function logoDaPagina(main){
    var img = main.querySelector('section img'), src = img && img.src;
    return src && /^(https?:)?\/\//.test(src) ? src : '/brand-assets/logo_thumbnail.svg';
  }
  function montar(){
    var main = document.querySelector('main'), cartao = main && main.querySelector('section.bg-white'), form = cartao && cartao.querySelector('form');
    if (!main || !cartao || !form) return; // não é a tela que se conhece: nada é tocado
    if (!estado) iniciar();
    var corpo = document.body;
    if (!corpo.querySelector('.dd-formas')) {
      // fora do #app: o palco não mexe em nenhum nó do Vue
      var svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('class', 'dd-formas'); svg.setAttribute('viewBox', '0 0 800 570'); svg.setAttribute('aria-hidden', 'true');
      svg.innerHTML = FORMAS_SVG;
      var selo = svg.querySelector('.selo');
      if (selo) { var logo = document.createElementNS(NS, 'image'); logo.setAttribute('href', logoDaPagina(main)); logo.setAttribute('x', '594'); logo.setAttribute('y', '150'); logo.setAttribute('width', '32'); logo.setAttribute('height', '32'); selo.appendChild(logo); }
      corpo.insertBefore(svg, corpo.firstChild); estado.criados.push(svg);
    }
    if (!corpo.querySelector('.dd-faixa')) novo(corpo, null, 'div', 'dd-faixa');
    if (!cartao.querySelector('.dd-login-cabeca')) {
      var cab = novo(form.parentElement, form, 'div', 'dd-login-cabeca');
      cab.innerHTML = '<h1>Bem-vindo ao <b>LOGIN</b></h1><p>Que bom te ver! Preencha os dados de login para acessar</p>';
    }
    if (!cartao.querySelector('.dd-ia')) {
      var ia = novo(cartao, null, 'div', 'dd-ia');
      ia.innerHTML = IA_SVG + '<div class="dd-ia-balao some" role="status" aria-live="polite"></div>';
      estado.ia = ia; estado.balao = ia.querySelector('.dd-ia-balao'); estado.ultimaFala = '';
      em(estado.parado ? 0 : 900, function(){ falar('oi'); });
      if (!estado.piscando) piscar(); // um laço de piscar só, mesmo que o Vue refaça o cartão
    }
    // o texto do link: no PRÓPRIO nó de texto (o Vue segue dono dele); o original volta ao desmontar
    var link = form.querySelector('a.text-link'), no = link && link.firstChild;
    if (no && no.nodeType === 3 && String(no.nodeValue).replace(/^\s+|\s+$/g, '') !== NOVO_TEXTO) {
      if (!estado.link || estado.link.no !== no) estado.link = { no: no, orig: no.nodeValue };
      no.nodeValue = NOVO_TEXTO;
    }
    var botao = filho(form, 'BUTTON');
    if (botao && !form.querySelector('.dd-lembrar')) {
      var lembrar = novo(form, botao, 'label', 'dd-lembrar'), marcado = true, salvo = null;
      try { marcado = localStorage.getItem(CHAVE_OFF) === null; salvo = localStorage.getItem(CHAVE); } catch (e) {}
      var caixa = document.createElement('input'); caixa.type = 'checkbox'; caixa.checked = marcado;
      lembrar.appendChild(caixa); lembrar.appendChild(document.createTextNode(' Lembrar meu e-mail neste computador'));
      var c = campos(form);
      // só uma vez por montagem (se a pessoa apagar o e-mail, não volta): e só o e-mail; a senha segue com o gerenciador de senhas do navegador
      if (!estado.preencheu && salvo && c.email && !c.email.value) {
        estado.preencheu = true;
        c.email.value = salvo;
        c.email.dispatchEvent(new Event('input', { bubbles: true }));
        if (c.senha) c.senha.focus();
      }
    }
    if (!cartao.querySelector('.dd-login-ajuda')) {
      var ajuda = novo(form.parentElement, null, 'div', 'dd-login-ajuda');
      var a = document.createElement('a'); a.href = SUPORTE; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Problema para entrar? Fale com o suporte';
      ajuda.appendChild(a);
    }
  }
  function desmontar(){
    var e = estado; if (!e) return; estado = null;
    e.timers.forEach(function(t){ clearTimeout(t); });
    e.ouvintes.forEach(function(o){ document.removeEventListener(o[0], o[1], true); });
    e.criados.forEach(function(n){ if (n.parentNode) n.parentNode.removeChild(n); });
    if (e.css && e.css.parentNode) e.css.parentNode.removeChild(e.css);
    if (e.fonte && e.fonte.parentNode) e.fonte.parentNode.removeChild(e.fonte);
    if (e.link && e.link.no.nodeValue === NOVO_TEXTO) e.link.no.nodeValue = e.link.orig;
    document.documentElement.removeAttribute(ATRIBUTO);
  }
  // o vigia: o Chatwoot troca de rota sem recarregar. Onde o navegador tem a Navigation API, ela avisa de CADA troca (pushState incluso) e o observador do DOM
  // só fica ligado enquanto a rota é /app/login (esperando o formulário aparecer): dentro do CRM não roda nada a cada mudança da tela. Sem a Navigation API,
  // o observador fica sempre ligado e só compara o endereço. Se o bloco falhar (o Chatwoot mudou a tela), desmonta tudo e não tenta mais nesta página.
  var quebrou = false, vigiando = false, temNavegacao = false, vigia = null;
  function vigiar(sim){
    if (!vigia || sim === vigiando) return; vigiando = sim;
    if (sim) vigia.observe(document.body || document.documentElement, { childList: true, subtree: true }); else vigia.disconnect();
  }
  function ver(){
    if (quebrou) return;
    try {
      if (naLogin()) montar(); else if (estado) desmontar();
      vigiar(!temNavegacao || naLogin());
    } catch (e) { quebrou = true; try { desmontar(); } catch (e2) {} try { vigiar(false); } catch (e3) {} }
  }
  try { vigia = new MutationObserver(ver); } catch (e) {}
  window.addEventListener('popstate', ver);
  try { if (window.navigation && window.navigation.addEventListener) { window.navigation.addEventListener('currententrychange', ver); temNavegacao = true; } } catch (e) {}
  ver();
})();`;

/** O JavaScript da tela de login, pronto para ir no `menu.js`; vazio quando `CHATWOOT_TELA_LOGIN=0`. */
export function telaLoginJs(env: NodeJS.ProcessEnv = process.env): string {
  if (!telaLoginLigada(env)) return '';
  return TELA_LOGIN_JS.split('__CSS__').join(JSON.stringify(CSS_TELA_LOGIN))
    .split('__FONTE__').join(JSON.stringify(FONTE_LOGIN))
    .split('__SUPORTE__').join(JSON.stringify(LINK_SUPORTE_LOGIN))
    .split('__AZUL__').join(JSON.stringify(AZUL_LOGIN));
}
