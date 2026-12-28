/**
 * Seletor de clínica do CRM Atende — «Em qual clínica você quer entrar?» (prévia aprovada pelo João em 16/12/2026: «pode subir pra prod»; referência visual:
 * `previas-crm-15-12/escolher-clinica.html`). Estilo «Selecione uma conta» do Kommo, com a cara da Doutor Digital: fundo navy, azul DD e âmbar, um cartão por clínica
 * (logo Doutor Hérnia nas da franquia, inicial colorida nas outras), os 3 selos de status (IA ativa · Traqueamento · Rastreio) e o número de conversas abertas.
 *
 * DE ONDE VEM CADA COISA (decisão técnica, a mais enxuta que o Chatwoot permite; nada é gravado em lugar nenhum):
 *  - AS CONTAS DA PESSOA: do servidor, que as lê do PERFIL da sessão do Chatwoot (`GET /api/v1/profile`, conferido). A lista nunca vem do pedido.
 *  - OS 3 SELOS: do servidor, `GET /api/public/funil/contas-status` (login do Chatwoot em X-CW-*). Eles saem da tabela `unit_automacoes`/`.env`/catálogo (as chaves `chatwoot-ia`,
 *    `chatwoot-capi`, `chatwoot-origem`), que o navegador não enxerga: ver `chatwoot-seletor-conta-dados.ts` e `controllers/seletor-conta.controller.ts`.
 *  - AS CONVERSAS ABERTAS: do PRÓPRIO Chatwoot, no navegador (`GET /api/v1/accounts/N/conversations/meta?status=open`, o login da pessoa, 4 por vez): o servidor não faz 14 consultas por abertura.
 *  - LOGOS: só `data:` (a Doutor Digital e a Doutor Hérnia vão dentro do script).
 *
 * QUANDO APARECE (só quando o servidor deixa: e-mail em `CHATWOOT_SELETOR_CONTA_EMAILS`; o bloco inteiro nem entra no `menu.js` com a lista vazia, que é o padrão):
 *  - na CHEGADA depois do login: o Chatwoot entra em /app/accounts/N/dashboard SEM recarregar; a tela abre uma vez por aba (sessionStorage `dd-seletor-visto`), só se a pessoa tem 2 contas ou mais.
 *    Link direto de conversa/contato (/conversations/123…) nunca abre a tela;
 *  - quando a pessoa pede: o ITEM «Trocar de clínica» do menu da esquerda (como a aba «Grupos»; só existe para quem o servidor liberou e que tem 2 contas ou mais), o endereço
 *    terminado em `#clinicas`, ou `window.ddAbrirSeletorDeClinica()`;
 *  - o «✕», a tecla Esc e o clique na clínica em que já está fecham; o clique em outra clínica ABRE a conta dela (`/app/accounts/N/dashboard`, carregando a página: a loja do Chatwoot é de uma conta só).
 *
 * Cuidados (testados): CSS escopado em `html[data-dd-seletor]` e SEM barra invertida; nós novos fora do `#app` do Vue (nenhum nó do Chatwoot é trocado ou movido); todo texto vindo do servidor ou do
 * Chatwoot entra por `textContent`; só LÊ (GET); nada no localStorage; a única escrita é a marca «já mostrei» no sessionStorage; ao fechar, desmonta tudo (atributo, style, nós, ouvintes).
 * Respeita `prefers-reduced-motion`. Sem rede ou com erro, a tela de erro tem «Tentar de novo» e «Fechar» (só quando a pessoa pediu; na chegada, falha em silêncio).
 * Custo de ligar a chave: o bloco (CSS, lógica e as duas logos, ~45 KB) vai no `menu.js` de TODAS as pessoas e cada aba que chega ao painel faz 1 GET à API (404 para quem não está na lista; o sessionStorage
 * evita repetir na mesma aba). É pequeno com a lista curta; se a rede crescer, a saída é uma sondagem leve antes de carregar o bloco.
 * Bloco INDEPENDENTE dentro do `menu.js` (`;try{ … }catch(e){}`): se falhar ao executar, o menu, a assistente e o guia seguem.
 */
import { LOGO_DD_PNG } from './marca-dd.js';
import { LOGO_DOUTOR_HERNIA_JPG } from './marca-doutor-hernia.js';
import { emailsDoSeletor } from './chatwoot-seletor-conta-dados.js';

const H = 'html[data-dd-seletor]';
const R = `${H} #dd-seletor`;

/** O CSS inteiro. UMA REGRA POR LINHA (o teste confere regra por regra): nada de seletor fora de `html[data-dd-seletor]`. */
export const CSS_SELETOR_CONTA = `
${H} body{overflow:hidden!important}
${R}{position:fixed;inset:0;z-index:2147483050;overflow:auto;box-sizing:border-box;color:#eef2fb;color-scheme:dark;font:400 15px/1.4 "Segoe UI",-apple-system,Roboto,Helvetica,Arial,sans-serif;--azul:#2f86f6;--ambar:#ffb300;--bg:#070d22;--surf:rgba(255,255,255,.045);--surf2:rgba(255,255,255,.07);--linha:rgba(255,255,255,.09);--linha2:rgba(255,255,255,.16);--cinza:#93a0c2;--cinza2:#6b78a0;--ok:#2bd48a;--alerta:#ffb84d;background:radial-gradient(1100px 620px at 12% -8%,rgba(47,134,246,.22) 0%,transparent 60%),radial-gradient(900px 560px at 100% 4%,rgba(255,179,0,.14) 0%,transparent 55%),radial-gradient(1000px 700px at 50% 120%,rgba(47,134,246,.10) 0%,transparent 60%),#070d22}
${R} *{box-sizing:border-box}
${R} .dd-sc-topo{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:20px 32px}
${R} .dd-sc-marca{display:flex;align-items:center;gap:13px;min-width:0}
${R} .dd-sc-marca img{width:38px;height:38px;flex:0 0 auto;filter:drop-shadow(0 4px 14px rgba(47,134,246,.5))}
${R} .dd-sc-wm{font-weight:800;font-size:15.5px;letter-spacing:.2px;color:#eef2fb}
${R} .dd-sc-wm small{display:block;font-weight:600;font-size:11.5px;color:var(--cinza);letter-spacing:.6px;text-transform:uppercase;margin-top:1px}
${R} .dd-sc-quem{display:flex;align-items:center;gap:11px;min-width:0}
${R} .dd-sc-mail{font-size:13px;color:var(--cinza);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
${R} .dd-sc-av{width:36px;height:36px;flex:0 0 auto;border-radius:50%;display:grid;place-items:center;font-size:12.5px;font-weight:800;color:#06122e;background:linear-gradient(145deg,var(--ambar),#ff9500);box-shadow:0 4px 12px rgba(255,179,0,.35)}
${R} .dd-sc-x{width:38px;height:38px;flex:0 0 auto;margin:0 0 0 4px;padding:0;border-radius:50%;border:1px solid var(--linha);background:transparent;color:var(--cinza);font:inherit;font-size:19px;line-height:1;cursor:pointer;display:grid;place-items:center}
${R} .dd-sc-x:hover{background:var(--surf2);color:#fff}
${R} .dd-sc-x:focus-visible,${R} .dd-sc-card:focus-visible,${R} .dd-sc-tente:focus-visible{outline:2px solid var(--azul);outline-offset:2px}
${R} .dd-sc-miolo{max-width:720px;margin:10px auto 70px;padding:0 24px}
${R} .dd-sc-oi{margin:26px 0 0;padding:0;font-size:36px;font-weight:800;line-height:1.15;letter-spacing:-.8px;background:linear-gradient(100deg,#fff 30%,#bcd4ff 70%);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;color:#fff}
${R} .dd-sc-sub{margin:9px 0 24px;font-size:15.5px;color:var(--cinza)}
${R} .dd-sc-busca{display:flex;align-items:center;gap:11px;margin:0 0 20px;padding:14px 17px;background:var(--surf);border:1px solid var(--linha);border-radius:15px;backdrop-filter:blur(6px);cursor:text}
${R} .dd-sc-busca:focus-within{border-color:var(--azul)}
${R} .dd-sc-busca svg{flex:0 0 auto}
${R} .dd-sc-busca input{flex:1;min-width:0;width:100%;height:auto;margin:0;padding:0;border:0;border-radius:0;outline:0;box-shadow:none;background:transparent;font:inherit;font-size:15px;color:#eef2fb}
${R} .dd-sc-busca input::placeholder{color:var(--cinza2);opacity:1}
${R} .dd-sc-card{display:flex;align-items:center;gap:17px;margin:0 0 13px;padding:17px 19px;background:var(--surf);border:1px solid var(--linha);border-radius:18px;color:inherit;text-decoration:none;cursor:pointer;backdrop-filter:blur(8px);transition:transform .14s ease,box-shadow .14s ease,border-color .14s ease,background .14s ease}
${R} .dd-sc-card:hover{transform:translateY(-2px);background:var(--surf2);border-color:var(--linha2);box-shadow:0 16px 40px rgba(0,0,0,.4),0 0 0 1px rgba(47,134,246,.25);color:inherit;text-decoration:none}
${R} .dd-sc-card.dd-sc-atual{border-color:rgba(47,134,246,.45)}
${R} .dd-sc-ava{position:relative;width:56px;height:56px;flex:0 0 auto;border-radius:16px;display:grid;place-items:center;font-weight:800;font-size:19px;color:#fff}
${R} .dd-sc-ava.dd-sc-logo{background:#fff;padding:7px}
${R} .dd-sc-ava img{width:100%;height:100%;object-fit:contain;border-radius:8px}
${R} .dd-sc-dot{position:absolute;right:-3px;bottom:-3px;width:15px;height:15px;border-radius:50%;background:var(--ok);border:3px solid var(--bg);box-shadow:0 0 0 1px var(--ok)}
${R} .dd-sc-dot.dd-sc-off{background:var(--cinza2);box-shadow:none}
${R} .dd-sc-mid{flex:1;min-width:0}
${R} .dd-sc-top{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px}
${R} .dd-sc-nome{font-weight:700;font-size:17.5px;color:#fff}
${R} .dd-sc-tag{font-size:10.5px;font-weight:700;padding:3px 9px;border-radius:20px;letter-spacing:.3px;text-transform:uppercase;background:rgba(47,134,246,.15);color:#bcd4ff;border:1px solid rgba(47,134,246,.35)}
${R} .dd-sc-tag.dd-sc-demo{background:rgba(255,179,0,.15);color:var(--ambar);border-color:rgba(255,179,0,.3)}
${R} .dd-sc-cid{margin:4px 0 9px;font-size:13px;color:var(--cinza)}
${R} .dd-sc-chips{display:flex;flex-wrap:wrap;gap:7px}
${R} .dd-sc-chip{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:9px;border:1px solid var(--linha);background:rgba(255,255,255,.03);color:var(--cinza);font-size:12px;font-weight:600}
${R} .dd-sc-chip i{width:7px;height:7px;border-radius:50%;background:var(--cinza2);display:inline-block}
${R} .dd-sc-chip.dd-sc-ok{color:#aef0d3;border-color:rgba(43,212,138,.3);background:rgba(43,212,138,.1)}
${R} .dd-sc-chip.dd-sc-ok i{background:var(--ok);box-shadow:0 0 7px var(--ok)}
${R} .dd-sc-chip.dd-sc-aviso{color:#ffd9a3;border-color:rgba(255,184,77,.3);background:rgba(255,184,77,.1)}
${R} .dd-sc-chip.dd-sc-aviso i{background:var(--alerta)}
${R} .dd-sc-chip.dd-sc-treino{color:#bcd4ff;border-color:rgba(47,134,246,.35);background:rgba(47,134,246,.1)}
${R} .dd-sc-chip.dd-sc-treino i{background:var(--azul)}
${R} .dd-sc-num{display:flex;align-items:center;gap:12px;flex:0 0 auto;text-align:right}
${R} .dd-sc-val b{display:block;font-size:26px;font-weight:800;line-height:1;background:linear-gradient(120deg,#fff,#9ec3ff);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;color:#fff}
${R} .dd-sc-val small{font-size:11.5px;color:var(--cinza)}
${R} .dd-sc-chev{font-size:24px;color:var(--cinza2)}
${R} .dd-sc-card:hover .dd-sc-chev{color:var(--azul)}
${R} .dd-sc-vazio{margin:6px 4px 0;font-size:14px;color:var(--cinza)}
${R} .dd-sc-vazio[hidden]{display:none}
${R} .dd-sc-erro{margin:6px 0 0;padding:18px 19px;border:1px solid rgba(255,184,77,.3);border-radius:18px;background:rgba(255,184,77,.08);color:#ffd9a3;font-size:14.5px}
${R} .dd-sc-tente{margin:12px 0 0;padding:9px 16px;border-radius:10px;border:1px solid rgba(255,184,77,.45);background:transparent;color:#ffd9a3;font:inherit;font-size:13.5px;font-weight:600;cursor:pointer}
${R} .dd-sc-rodape{display:flex;align-items:center;gap:9px;margin:18px 0 0;padding:0 4px;font-size:13px;color:var(--cinza)}
${R} .dd-sc-rodape svg{flex:0 0 auto;color:var(--azul)}
${R} .dd-sc-rodape b{color:#bcd4ff;font-weight:600}
@media (max-width:560px){
${R} .dd-sc-topo{padding:14px 16px}
${R} .dd-sc-mail{display:none}
${R} .dd-sc-miolo{padding:0 14px}
${R} .dd-sc-oi{font-size:26px}
${R} .dd-sc-card{gap:12px;padding:14px}
${R} .dd-sc-ava{width:46px;height:46px;font-size:16px}
${R} .dd-sc-val b{font-size:22px}
}
@media (prefers-reduced-motion:reduce){
${R} .dd-sc-card{transition:none}
${R} .dd-sc-card:hover{transform:none}
}
`.trim();

/**
 * A lógica PURA (sem DOM), testável: uma expressão que devolve um objeto de funções. Sem crases nem «${» aqui dentro (String.raw).
 * Estados: ligado | seco | desligado | misto | null (conta sem unidade: sem dado).
 */
export const LOGICA_SELETOR_CONTA = String.raw`(function(){
  var TEXTO = {
    ia: { ligado: 'IA ativa', seco: 'IA em treino', desligado: 'IA desligada', misto: 'IA em parte' },
    capi: { ligado: 'Traqueamento', seco: 'Traq. em treino', desligado: 'Traq. a ligar', misto: 'Traq. em parte' },
    origem: { ligado: 'Rastreio', seco: 'Rastreio em treino', desligado: 'Rastreio a ligar', misto: 'Rastreio em parte' }
  };
  var PALETA = [['#8257e6', '#5d35c4'], ['#16a085', '#0e7a64'], ['#e0663a', '#b84a22'], ['#2f86f6', '#1b5fc4'], ['#d6457a', '#a82c5a'], ['#c79a1b', '#9a7410']];
  function selo(chave, estado){
    var t = TEXTO[chave] && TEXTO[chave][estado]; if (!t) return null;
    var classe = estado === 'ligado' ? 'ok' : estado === 'seco' ? 'treino' : estado === 'misto' ? 'aviso' : (chave === 'ia' ? 'neutro' : 'aviso');
    return { classe: classe, texto: t };
  }
  function selosDaConta(c){
    if (c.demo) return [{ classe: 'neutro', texto: 'Modo treino' }];
    var lista = [selo('ia', c.ia), selo('capi', c.capi), selo('origem', c.origem)].filter(Boolean);
    return lista.length ? lista : [{ classe: 'neutro', texto: 'Sem dados de status' }];
  }
  function pontoDaConta(c){ return c.demo ? null : c.ia === 'ligado' ? 'on' : (c.ia === 'seco' || c.ia === 'desligado') ? 'off' : null; } // sem dado (ou só em parte) não se afirma nem «ativa» nem «desligada»
  function numerosTexto(n){ return n > 1 ? n + ' números' : n === 1 ? '1 número' : ''; }
  function subtitulo(c){
    var base = c.demo ? 'para treinar a equipe' : (c.cidade || (c.slug ? 'conta própria' : ''));
    return [base, numerosTexto(c.numeros)].filter(Boolean).join(' · ');
  }
  // n: número de conversas abertas; undefined = ainda lendo; null = o Chatwoot não respondeu
  function contagem(c, n){
    if (n === undefined) return { valor: '…', rotulo: '' };
    if (n === null) return { valor: '—', rotulo: 'sem leitura' };
    if (n === 0 && c.demo) return { valor: '', rotulo: 'sem conversas' };
    return { valor: String(n), rotulo: n === 1 ? 'aberta' : 'abertas' };
  }
  function normalizar(s){ return String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
  function filtrar(contas, termo){
    var palavras = normalizar(termo).split(/\s+/).filter(Boolean);
    if (!palavras.length) return contas.slice();
    return contas.filter(function(c){ var alvo = normalizar(c.nome + ' ' + (c.cidade || '')); return palavras.every(function(p){ return alvo.indexOf(p) >= 0; }); });
  }
  function iniciais(nome){
    var s = String(nome || '').replace(/^(doutor|dr\.?|dra\.?)\s+h[eé]rnia\s+/i, '').replace(/^\s+|\s+$/g, ''), p = s.split(/\s+/).filter(Boolean);
    if (!p.length) return '?';
    return (p.length === 1 ? p[0].slice(0, 2) : p[0].charAt(0) + p[1].charAt(0)).toUpperCase();
  }
  function cor(nome, demo){ if (demo) return ['#8b97b5', '#59647f']; var h = 0, s = String(nome || ''); for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 9973; return PALETA[h % PALETA.length]; }
  function contaDaUrl(path){ var m = /\/accounts\/(\d+)/.exec(String(path || '')); return m ? Number(m[1]) : null; }
  // a chegada depois do login: o painel da conta, nunca uma conversa, um contato ou outra tela (link direto não é interrompido)
  function ehChegada(path, visto){ return !visto && /^\/app\/accounts\/\d+(\/dashboard)?\/?$/.test(String(path || '')); }
  function subDaTela(contas){
    var todas = contas.length > 0 && contas.every(function(c){ return c.papel === 'administrator'; });
    return (todas ? 'Você é administrador de todas. ' : '') + 'Escolha uma para abrir o atendimento.';
  }
  function iniciaisDaPessoa(nome, email){
    var p = String(nome || '').split(/\s+/).filter(Boolean);
    if (p.length >= 2) return (p[0].charAt(0) + p[p.length - 1].charAt(0)).toUpperCase();
    var e = String(email || '').split('@')[0].replace(/[^a-zA-Z0-9]/g, '');
    return (p.length === 1 ? p[0].slice(0, 2) : e.slice(0, 2) || '?').toUpperCase();
  }
  function endereco(conta){ return '/app/accounts/' + Number(conta) + '/dashboard'; }
  return { selo: selo, selosDaConta: selosDaConta, pontoDaConta: pontoDaConta, subtitulo: subtitulo, contagem: contagem, filtrar: filtrar, normalizar: normalizar, iniciais: iniciais, cor: cor, contaDaUrl: contaDaUrl, ehChegada: ehChegada, subDaTela: subDaTela, iniciaisDaPessoa: iniciaisDaPessoa, endereco: endereco };
})()`;

// String.raw: o que está aqui é o JavaScript que o navegador recebe. Sem crases nem «${» aqui dentro (o CSS, as logos e a lógica entram pelos marcadores __X__).
const SELETOR_JS = String.raw`(function(){
  if (window.top !== window || window.__ddSeletorConta) return; window.__ddSeletorConta = 1;
  var AGENTE = __AGENTE__, CSS = __CSS__, LOGO_DD = __LOGO_DD__, LOGO_DH = __LOGO_DH__, L = __LOGICA__;
  var ATRIBUTO = 'data-dd-seletor', VISTO = 'dd-seletor-visto', HASH = '#clinicas', NS = 'http://www.w3.org/2000/svg';
  var estado = null;           // só existe enquanto a tela está aberta
  var liberado = null;         // null = ainda não sei; false = o servidor disse que não é para esta pessoa; true = pode
  var pedindo = null, tentou = false, gravou = false, hashTratado = false, sequencia = 0;
  var clienteNegado = null;    // o login (X-CW-Client) para o qual o servidor disse 404: a MESMA resposta vale para «desligado», «sessão vencida» e «fora da lista», então só vale para ESTE login; outro login pergunta de novo

  function sessao(){
    var m = document.cookie.match(/(?:^|; )cw_d_session_info=([^;]*)/); if (!m) return null;
    try { var j = JSON.parse(decodeURIComponent(m[1])); return j['access-token'] && j.client && j.uid ? { token: j['access-token'], client: j.client, uid: j.uid } : null; } catch (e) { return null; }
  }
  // «já tratei a chegada»: na MEMÓRIA desta página assim que tenta (não martela o servidor a cada volta ao painel) e no sessionStorage SÓ com resposta definitiva (tela mostrada,
  // servidor «desligado», menos de 2 contas): uma falha passageira, ou a página recarregada no meio (o endereço da clínica redireciona na chegada), não gasta a chance da aba
  function jaVisto(){
    if (tentou) return true;
    // lê as DUAS marcas: se o setItem falhou (armazenamento cheio) mas o getItem funciona e devolve null, a marca está em window.name
    var marcada = false;
    try { marcada = sessionStorage.getItem(VISTO) === '1'; } catch (e) {}
    return marcada || String(window.name || '').indexOf(VISTO) >= 0;
  }
  function marcarVisto(){
    tentou = true; if (gravou) return; gravou = true;
    try { sessionStorage.setItem(VISTO, '1'); } catch (e) { try { if (String(window.name || '').indexOf(VISTO) < 0) window.name = (String(window.name || '') + ' ' + VISTO).trim(); } catch (e2) {} }
  }
  // 404 = «não é para este login» (desligado, sessão vencida ou fora da lista; o servidor não diz qual): vale só para este login, e só na memória desta página
  function negar(){ var s = sessao(); liberado = false; tentou = false; podeTrocar = false; itemDoMenu(); clienteNegado = s ? s.client : null; } // tentou volta a false: o login NOVO tem direito à chegada
  function bloqueado(){ var s = sessao(); return liberado === false && !!s && s.client === clienteNegado; }

  // as contas e os selos: SÓ leitura, com o login de quem está na tela
  function pedir(){
    if (pedindo) return pedindo;
    var s = sessao(); if (!s) return Promise.resolve({ ok: false });
    pedindo = fetch(AGENTE + '/api/public/funil/contas-status', { headers: { 'X-CW-Token': s.token, 'X-CW-Client': s.client, 'X-CW-Uid': s.uid } })
      .then(function(r){
        if (r.status === 404) return { ok: false, desligado: true };
        if (!r.ok) return { ok: false };
        return r.json().then(function(j){ return j && Array.isArray(j.contas) ? { ok: true, dados: j } : { ok: false }; });
      })
      .catch(function(){ return { ok: false }; })
      .then(function(r){ pedindo = null; return r; });
    return pedindo;
  }

  function no(tag, classe, texto){ var n = document.createElement(tag); if (classe) n.className = classe; if (texto != null) n.textContent = texto; return n; }
  function svgLupa(){
    var s = document.createElementNS(NS, 'svg'); s.setAttribute('width', '18'); s.setAttribute('height', '18'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', '#6b78a0'); s.setAttribute('stroke-width', '2.2'); s.setAttribute('aria-hidden', 'true');
    s.innerHTML = '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4-4"/>'; return s;
  }
  function svgInfo(){
    var s = document.createElementNS(NS, 'svg'); s.setAttribute('width', '15'); s.setAttribute('height', '15'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2'); s.setAttribute('aria-hidden', 'true');
    s.innerHTML = '<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/>'; return s;
  }

  function cartao(c, atual){
    var a = no('a', 'dd-sc-card' + (c.conta === atual ? ' dd-sc-atual' : ''));
    a.href = L.endereco(c.conta); a.setAttribute('data-conta', String(c.conta));
    var ava = no('div', 'dd-sc-ava' + (c.marca === 'hernia' ? ' dd-sc-logo' : ''));
    if (c.marca === 'hernia') { var im = document.createElement('img'); im.src = LOGO_DH; im.alt = ''; ava.appendChild(im); }
    else { var k = L.cor(c.nome, c.demo); ava.style.background = 'linear-gradient(145deg,' + k[0] + ',' + k[1] + ')'; ava.appendChild(document.createTextNode(L.iniciais(c.nome))); }
    var ponto = L.pontoDaConta(c);
    if (ponto) ava.appendChild(no('span', 'dd-sc-dot' + (ponto === 'off' ? ' dd-sc-off' : '')));
    a.appendChild(ava);
    var mid = no('div', 'dd-sc-mid'), topo = no('div', 'dd-sc-top');
    topo.appendChild(no('span', 'dd-sc-nome', c.nome));
    if (c.demo) topo.appendChild(no('span', 'dd-sc-tag dd-sc-demo', 'Demonstração'));
    if (c.conta === atual) topo.appendChild(no('span', 'dd-sc-tag', 'Você está aqui'));
    mid.appendChild(topo);
    mid.appendChild(no('div', 'dd-sc-cid', L.subtitulo(c)));
    var chips = no('div', 'dd-sc-chips');
    L.selosDaConta(c).forEach(function(s){ var ch = no('span', 'dd-sc-chip' + (s.classe === 'neutro' ? '' : ' dd-sc-' + s.classe)); ch.appendChild(document.createElement('i')); ch.appendChild(document.createTextNode(s.texto)); chips.appendChild(ch); });
    mid.appendChild(chips); a.appendChild(mid);
    var num = no('div', 'dd-sc-num'), val = no('div', 'dd-sc-val');
    val.appendChild(no('b', '')); val.appendChild(no('small', '')); num.appendChild(val); num.appendChild(no('span', 'dd-sc-chev', '›')); a.appendChild(num);
    pintarContagem(a, c, undefined);
    return a;
  }
  function pintarContagem(a, c, n){
    var t = L.contagem(c, n), b = a.querySelector('.dd-sc-val b'), s = a.querySelector('.dd-sc-val small');
    if (b) { b.textContent = t.valor; b.style.display = t.valor ? '' : 'none'; }
    if (s) s.textContent = t.rotulo;
  }

  // as conversas abertas de cada conta: do PRÓPRIO Chatwoot, com o login da pessoa, 4 por vez. Falhou = «—» (nunca um zero inventado)
  function contarAbertas(e, contas){
    var s = sessao(), i = 0, ativos = 0;
    if (!s) { contas.forEach(function(c){ pintarDaConta(e, c, null); }); return; }
    function prox(){
      while (ativos < 4 && i < contas.length) {
        (function(c){
          ativos++;
          fetch('/api/v1/accounts/' + c.conta + '/conversations/meta?status=open', { headers: { 'access-token': s.token, client: s.client, uid: s.uid, Accept: 'application/json' } })
            .then(function(r){ return r.ok ? r.json() : null; })
            .then(function(j){ var m = j && j.meta; return m && typeof m.all_count === 'number' ? m.all_count : null; })
            .catch(function(){ return null; })
            .then(function(n){ ativos--; pintarDaConta(e, c, n); prox(); });
        })(contas[i++]);
      }
    }
    prox();
  }
  function pintarDaConta(e, c, n){ if (estado !== e) return; var a = e.porConta[c.conta]; if (a) pintarContagem(a, c, n); }

  function foco(e){ return [].slice.call(e.raiz.querySelectorAll('button,a,input')).filter(function(n){ return !n.hidden; }); }
  function aoTeclar(ev){
    var e = estado; if (!e) return;
    if (ev.key === 'Escape') { ev.preventDefault(); if (ev.stopPropagation) ev.stopPropagation(); fechar(); return; } // o Esc é só do seletor: não fecha o painel do Chatwoot que está por trás
    if (ev.key === 'Tab') {
      var f = foco(e); if (!f.length) return;
      var dentro = e.raiz.contains ? e.raiz.contains(document.activeElement) : true;
      if (!dentro) { ev.preventDefault(); f[0].focus(); }
      else if (ev.shiftKey && document.activeElement === f[0]) { ev.preventDefault(); f[f.length - 1].focus(); }
      else if (!ev.shiftKey && document.activeElement === f[f.length - 1]) { ev.preventDefault(); f[0].focus(); }
    }
  }

  function montar(dados, falha){
    if (estado) return;
    marcarVisto(); // a pessoa viu a tela nesta aba: a abertura automática da chegada não volta
    var e = estado = { id: ++sequencia, criados: [], ouvintes: [], raiz: null, css: null, porConta: {}, voltarFoco: document.activeElement, contas: dados ? dados.contas : [] };
    document.documentElement.setAttribute(ATRIBUTO, '');
    var css = document.createElement('style'); css.setAttribute('data-dd-seletor-css', '1'); css.textContent = CSS; document.head.appendChild(css); e.css = css;
    var raiz = no('div', ''); raiz.id = 'dd-seletor'; raiz.setAttribute('role', 'dialog'); raiz.setAttribute('aria-modal', 'true'); raiz.setAttribute('aria-label', 'Escolher clínica'); e.raiz = raiz;

    var topo = no('div', 'dd-sc-topo'), marca = no('div', 'dd-sc-marca'), img = document.createElement('img'); img.src = LOGO_DD; img.alt = 'Doutor Digital';
    marca.appendChild(img);
    var wm = no('div', 'dd-sc-wm', 'Doutor Digital'); wm.appendChild(no('small', '', 'Atende')); marca.appendChild(wm); topo.appendChild(marca);
    var quem = no('div', 'dd-sc-quem'), q = dados && dados.quem ? dados.quem : {};
    if (q.email) quem.appendChild(no('span', 'dd-sc-mail', q.email));
    quem.appendChild(no('span', 'dd-sc-av', L.iniciaisDaPessoa(q.nome, q.email)));
    var x = no('button', 'dd-sc-x', '✕'); x.type = 'button'; x.title = 'Fechar'; x.setAttribute('aria-label', 'Fechar'); x.addEventListener('click', fechar); quem.appendChild(x);
    topo.appendChild(quem); raiz.appendChild(topo);

    var miolo = no('div', 'dd-sc-miolo');
    miolo.appendChild(no('h1', 'dd-sc-oi', 'Em qual clínica você quer entrar?'));
    if (falha) {
      miolo.appendChild(no('p', 'dd-sc-sub', ''));
      var caixa = no('div', 'dd-sc-erro', 'Não consegui carregar as clínicas agora. Confira a internet e tente de novo.');
      var tente = no('button', 'dd-sc-tente', 'Tentar de novo'); tente.type = 'button';
      tente.addEventListener('click', function(){ fechar(); abrir(true); });
      caixa.appendChild(document.createElement('br')); caixa.appendChild(tente); miolo.appendChild(caixa);
    } else {
      miolo.appendChild(no('p', 'dd-sc-sub', L.subDaTela(e.contas)));
      var busca = no('label', 'dd-sc-busca'); busca.appendChild(svgLupa());
      var campo = document.createElement('input'); campo.type = 'text'; campo.placeholder = 'Buscar clínica…'; campo.setAttribute('aria-label', 'Buscar clínica'); campo.autocomplete = 'off'; busca.appendChild(campo); miolo.appendChild(busca);
      var lista = no('div', 'dd-sc-lista'), vazio = no('p', 'dd-sc-vazio', 'Nenhuma clínica com esse nome.'); vazio.hidden = true;
      var atual = L.contaDaUrl(location.pathname);
      e.contas.forEach(function(c){ var a = cartao(c, atual); e.porConta[c.conta] = a; lista.appendChild(a); });
      miolo.appendChild(lista); miolo.appendChild(vazio);
      var rod = no('div', 'dd-sc-rodape'); rod.appendChild(svgInfo()); rod.appendChild(no('span', '', 'Mais clínicas aparecem aqui assim que saem do Kommo e entram no CRM.')); miolo.appendChild(rod);
      var cartoes = [].slice.call(lista.querySelectorAll('.dd-sc-card'));
      function aplicarBusca(){
        var achadas = L.filtrar(e.contas, campo.value).map(function(c){ return c.conta; });
        cartoes.forEach(function(a){ a.hidden = achadas.indexOf(Number(a.getAttribute('data-conta'))) < 0; a.style.display = a.hidden ? 'none' : ''; });
        vazio.hidden = achadas.length > 0;
      }
      campo.addEventListener('input', aplicarBusca);
      campo.addEventListener('keydown', function(ev){ if (ev.key !== 'Enter') return; var p = cartoes.filter(function(a){ return !a.hidden; })[0]; if (p) { ev.preventDefault(); ir(p); } });
      lista.addEventListener('click', function(ev){
        var a = ev.target && ev.target.closest && ev.target.closest('.dd-sc-card'); if (!a) return;
        if (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button === 1) return; // nova aba/janela: o navegador cuida
        ev.preventDefault(); ir(a);
      });
      e.campo = campo;
    }
    raiz.appendChild(miolo);
    document.body.appendChild(raiz); e.criados.push(raiz);
    document.addEventListener('keydown', aoTeclar, true); e.ouvintes.push(['keydown', aoTeclar]);
    try { (e.campo || x).focus(); } catch (er) {}
    if (!falha) contarAbertas(e, e.contas);
  }
  // a clínica onde a pessoa já está só fecha a tela; outra clínica carrega a conta dela (a loja do Chatwoot é de uma conta só)
  function ir(a){
    var conta = Number(a.getAttribute('data-conta'));
    if (conta === L.contaDaUrl(location.pathname)) { fechar(); return; }
    location.assign(L.endereco(conta));
  }
  function fechar(){
    var e = estado; if (!e) return; estado = null;
    e.ouvintes.forEach(function(o){ document.removeEventListener(o[0], o[1], true); });
    e.criados.forEach(function(n){ if (n.parentNode) n.parentNode.removeChild(n); });
    if (e.css && e.css.parentNode) e.css.parentNode.removeChild(e.css);
    document.documentElement.removeAttribute(ATRIBUTO);
    // o #clinicas sai do endereço (replaceState não avisa ninguém): o próximo pedido por ele tem de valer de novo
    if (location.hash === HASH) { try { history.replaceState(history.state, '', location.pathname + location.search); } catch (er) {} }
    hashTratado = false;
    try { if (e.voltarFoco && e.voltarFoco.focus) e.voltarFoco.focus(); } catch (er2) {}
  }

  // explicito = a pessoa pediu (#clinicas); senão é a chegada depois do login (uma vez por aba, só com 2 contas ou mais, e falha em silêncio)
  function abrir(explicito){
    if (estado || bloqueado()) return;
    if (!explicito && jaVisto()) return;
    if (!sessao()) return; // ainda sem login (a página de entrada): não gasta a chance da chegada, que vale quando a sessão existir
    if (!explicito) tentou = true;
    pedir().then(function(r){
      if (r.desligado) { negar(); return; }
      if (estado) return;
      if (!r.ok) { if (explicito) montar(null, true); return; }
      liberado = true; clienteNegado = null;
      if (!explicito && r.dados.contas.length < 2) { marcarVisto(); return; } // com uma conta só não há o que escolher
      if (!explicito && !L.ehChegada(location.pathname, false)) return; // quem já saiu do painel enquanto a resposta vinha não é interrompido
      montar(r.dados, false);
    });
  }
  window.ddAbrirSeletorDeClinica = function(){ abrir(true); };

  // ── O item «Trocar de clínica» no menu da esquerda (como a aba «Grupos»): copiado do «Contatos», com o mesmo visual. Só nasce depois de o SERVIDOR liberar (e-mail da lista) e de a pessoa ter 2 contas
  // ou mais; antes disso, e para todo o resto do mundo, o menu fica exatamente como está. O clique abre a tela (o endereço #clinicas é o reserva: Ctrl+clique e «abrir em nova aba» também funcionam).
  var MARCA_MENU = 'data-dd-clinicas-menu', CONTATOS = 'aside a[href*="/contacts"], nav a[href*="/contacts"]', NOSSOS = '[data-numeros-menu],[data-relatorios-menu],[data-resgate-menu],[data-ia-menu],[data-grupos-menu]';
  var ICONE_MENU = '<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/><path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/><path d="M10 6h4"/><path d="M10 10h4"/><path d="M10 14h4"/><path d="M10 18h4"/>';
  var podeTrocar = false, consultouMenu = false, tentarMenuDepoisDe = 0, vigiaMenu = null;
  function itemAtual(){ return document.querySelector('[' + MARCA_MENU + ']'); }
  function primeiroTexto(n){
    for (var i = 0; i < n.childNodes.length; i++) {
      var c = n.childNodes[i];
      if (c.nodeType === 3 && c.nodeValue.trim()) return c;
      if (c.nodeType === 1) { var f = primeiroTexto(c); if (f) return f; }
    }
    return null;
  }
  function itemDoMenu(){
    var ja = itemAtual();
    if (!podeTrocar) { if (ja && ja.parentNode) ja.parentNode.removeChild(ja); return; }
    if (ja && ja.isConnected !== false) return;
    var contatos = document.querySelector(CONTATOS); if (!contatos) return;
    var base = contatos.closest('li') || contatos, novo = base.cloneNode(true);
    novo.setAttribute(MARCA_MENU, '1');
    var link = novo.tagName === 'A' ? novo : novo.querySelector('a');
    if (link) {
      link.setAttribute('href', HASH); link.removeAttribute('aria-current'); link.removeAttribute('target');
      ['router-link-active', 'router-link-exact-active', 'text-n-slate-12', 'bg-n-alpha-2', 'font-medium'].forEach(function(k){ link.classList.remove(k); });
      link.classList.add('text-n-slate-11');
    }
    [].slice.call(novo.querySelectorAll('ul, [role="group"]')).forEach(function(u){ if (u.parentNode) u.parentNode.removeChild(u); });
    var t = primeiroTexto(novo); if (t) t.nodeValue = 'Trocar de clínica';
    var velho = novo.querySelector('svg, [class^="i-"], [class*=" i-"]');
    if (velho && velho.parentNode) {
      var orig = base.querySelector('svg, [class^="i-"], [class*=" i-"]'), r = orig && orig.getBoundingClientRect ? orig.getBoundingClientRect() : null, lado = r && r.width ? Math.round(r.width) : 16;
      var svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', String(lado)); svg.setAttribute('height', String(lado)); svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '2'); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round'); svg.setAttribute('aria-hidden', 'true'); svg.style.flexShrink = '0';
      var cls = String(velho.getAttribute('class') || '').split(/\s+/).filter(function(k){ return k && !/^i-/.test(k); }).join(' ');
      if (cls) svg.setAttribute('class', cls);
      svg.innerHTML = ICONE_MENU; velho.parentNode.replaceChild(svg, velho);
    }
    novo.addEventListener('click', function(ev){
      if (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button === 1) return; // nova aba/janela: o navegador abre o #clinicas
      ev.preventDefault(); ev.stopPropagation(); abrir(true);
    }, true);
    var nossos = document.querySelectorAll(NOSSOS), depois = nossos.length ? nossos[nossos.length - 1] : base;
    depois.parentNode.insertBefore(novo, depois.nextSibling);
  }
  // o servidor diz se esta pessoa pode (e se tem 2 contas ou mais); uma pergunta por página, e só quando o menu do Chatwoot já nasceu (sem menu não há onde pôr o item)
  function prepararMenu(){
    if (consultouMenu || bloqueado() || Date.now() < tentarMenuDepoisDe) return;
    if (!/\/app\/accounts\//.test(location.pathname) || !sessao() || !document.querySelector(CONTATOS)) return;
    consultouMenu = true;
    pedir().then(function(r){
      if (r.desligado) { negar(); consultouMenu = false; return; } // só para este login: outro login (ou o mesmo, depois de entrar de novo) pergunta outra vez
      if (!r.ok) { consultouMenu = false; tentarMenuDepoisDe = Date.now() + 30000; return; } // falha passageira: tenta de novo daqui a 30 s, não a cada mudança da tela
      liberado = true; clienteNegado = null; podeTrocar = r.dados.contas.length >= 2; itemDoMenu();
      if (!podeTrocar && vigiaMenu) { vigiaMenu.disconnect(); vigiaMenu = null; } // uma conta só: não há o que trocar, o vigia do menu não tem mais serviço
    });
  }
  function passarMenu(){ try { if (podeTrocar) itemDoMenu(); else prepararMenu(); } catch (e) {} }
  try { if (typeof MutationObserver === 'function') { vigiaMenu = new MutationObserver(passarMenu); vigiaMenu.observe(document.documentElement, { childList: true, subtree: true }); } } catch (e) {}

  // o Chatwoot troca de rota sem recarregar: confere o endereço a cada troca (a Navigation API avisa de todas; sem ela, de reserva, a cada 1,2 s só comparando texto)
  var temNavegacao = false, relogio = 0;
  function ver(){
    try {
      if (bloqueado()) { if (relogio) { clearInterval(relogio); relogio = 0; } }
      var pedido = location.hash === HASH;
      if (pedido) { if (!hashTratado) { hashTratado = true; abrir(true); } }
      else { hashTratado = false; if (!estado && L.ehChegada(location.pathname, jaVisto())) abrir(false); }
      passarMenu();
    } catch (e) {}
  }
  window.addEventListener('hashchange', ver);
  window.addEventListener('popstate', ver);
  try { if (window.navigation && window.navigation.addEventListener) { window.navigation.addEventListener('currententrychange', ver); temNavegacao = true; } } catch (e) {}
  if (!temNavegacao) relogio = setInterval(ver, 1200);
  ver();
})();`;

/** Entra no `menu.js` só com `CHATWOOT_SELETOR_CONTA_EMAILS` preenchida (padrão: vazia = nem um byte). O servidor ainda confere o e-mail a cada pedido de dado. */
export function seletorContaLigado(env: NodeJS.ProcessEnv = process.env): boolean {
  return emailsDoSeletor(env).length > 0;
}

/** O JavaScript do seletor, pronto para ir no `menu.js`; vazio sem a chave. `origem` = o endereço do servidor (JSON). */
export function seletorContaJs(origem: string, env: NodeJS.ProcessEnv = process.env): string {
  if (!seletorContaLigado(env)) return '';
  return SELETOR_JS.split('__AGENTE__').join(origem)
    .split('__CSS__').join(JSON.stringify(CSS_SELETOR_CONTA))
    .split('__LOGO_DD__').join(JSON.stringify(LOGO_DD_PNG))
    .split('__LOGO_DH__').join(JSON.stringify(LOGO_DOUTOR_HERNIA_JPG))
    .split('__LOGICA__').join(LOGICA_SELETOR_CONTA);
}
