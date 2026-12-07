/**
 * O painel lateral. Mostra o cartão da conversa aberta no WhatsApp Web e tem os botões de pausar/religar a IA e dos sinais (Lead qualificado, Agendou).
 *
 * Fala com DOIS lados: (1) a aba do WhatsApp Web, só para saber QUAL conversa está aberta (`conteudo.js` responde `ler-agora`);
 * (2) o NOSSO servidor, com o token do login. Não toca no WhatsApp em nada além disso. Tudo que vem do servidor entra na tela por `textContent`
 * (nunca `innerHTML`): nome de paciente com `<` não vira código.
 */
'use strict';
(function () {
  var Api = self.DDApi;
  var Visao = self.DDVisao;
  var BASE = self.DD_CONFIG.BASE;
  var el = function (id) { return document.getElementById(id); };

  var sessao = null; // { token, expiraEm, unidade, nome }
  var conversaAtual = null; // id da conversa do CRM mostrada
  var seq = 0; // descarta resposta atrasada de uma conversa que já não é a aberta

  function mostrar(ids) {
    ['entrar', 'aviso', 'manual', 'candidatos', 'cartao', 'sem-cartao'].forEach(function (id) { el(id).hidden = ids.indexOf(id) < 0; });
  }

  function aviso(tipo, texto) {
    var a = el('aviso');
    a.className = 'aviso ' + tipo;
    a.textContent = texto;
  }

  function limpar(no) {
    while (no.firstChild) no.removeChild(no.firstChild);
  }

  // ── sessão ──
  function guardarSessao(s) {
    sessao = s;
    return new Promise(function (r) { chrome.storage.local.set({ sessao: s }, r); });
  }
  function apagarSessao() {
    sessao = null;
    return new Promise(function (r) { chrome.storage.local.remove(['sessao', 'escolhas'], r); }); // `escolhas`: sobra de versões antigas, não fica no disco depois da sessão
  }

  /**
   * Sem sessão a tela não guarda NADA do paciente anterior (computador compartilhado): descarta resposta ainda a caminho (seq),
   * esquece a conversa e esvazia cartão, lista, texto e o telefone digitado.
   */
  function esquecerATela() {
    ++seq;
    conversaAtual = null;
    ['c-nome', 'c-tipo', 'c-etapa', 'c-ia', 'c-resultado', 'sem-cartao-texto'].forEach(function (id) { el(id).textContent = ''; });
    limpar(el('c-dados'));
    limpar(el('lista-candidatos'));
    el('f-telefone').value = '';
    // o resto do que o cartão deixa pintado: situação da IA, resultado, botões de sinal e de pausa
    el('c-ia').className = 'ia';
    el('c-resultado').className = 'resultado';
    ['b-lead', 'b-agendou'].forEach(function (id) { el(id).hidden = true; el(id).disabled = false; });
    el('b-pausar').hidden = false;
    el('b-pausar').disabled = false;
    el('b-religar').hidden = true;
    el('b-religar').disabled = false;
  }

  function mostrarEntrar(mensagem) {
    esquecerATela();
    el('sair').hidden = true;
    el('digitar').hidden = true; // «Digitar o telefone» só existe com login: sem sessão o «Buscar» não tem token
    el('unidade').textContent = '';
    mostrar(mensagem ? ['entrar', 'aviso'] : ['entrar']);
    if (mensagem) aviso('erro', mensagem);
  }

  /** Resposta do servidor: sessão que caiu volta para a tela de entrada; o resto vira mensagem. Devolve true se tratou. */
  function tratarErro(r, tokenDaChamada) {
    // 401 atrasado de uma chamada feita com OUTRO token (pediu, saiu, entrou de novo): não derruba a sessão nova
    if (tokenDaChamada && (!sessao || sessao.token !== tokenDaChamada)) return true;
    if (r.status === 401) {
      apagarSessao().then(function () { mostrarEntrar(Visao.mensagemDeErro(r)); });
      return true;
    }
    return false;
  }

  // ── a conversa ──
  function pedirLeitura() {
    chrome.tabs.query({ active: true, currentWindow: true }, function (abas) {
      var aba = abas && abas[0];
      if (!aba) return aoLer(null);
      chrome.tabs.sendMessage(aba.id, { tipo: 'ler-agora' }, function (l) {
        if (chrome.runtime.lastError) return aoLer(null); // aba que não é do WhatsApp Web (ou ainda carregando)
        aoLer(l);
      });
    });
  }

  // só vale a leitura da aba ATIVA desta janela: outra aba do WhatsApp Web (ou outra janela) mexendo no fundo não troca o cartão de quem está atendendo
  chrome.runtime.onMessage.addListener(function (msg, quem) {
    if (!(msg && msg.tipo === 'leitura' && quem && quem.tab)) return;
    chrome.tabs.query({ active: true, currentWindow: true }, function (abas) {
      if (abas && abas[0] && abas[0].id === quem.tab.id) aoLer(msg.leitura);
    });
  });

  function aoLer(l) {
    ++seq; // qualquer resposta ainda a caminho é de uma leitura anterior: descarta
    if (!sessao) return;
    var a = Visao.avisoDaLeitura(l);
    if (a) {
      conversaAtual = null; // sem conversa válida aberta: nenhum botão age sobre o cartão antigo
      aviso(a.tipo, a.texto);
      mostrar(a.tipo === 'dom_mudou' ? ['aviso', 'manual'] : ['aviso']);
      if (a.tipo === 'dom_mudou') Api.saude(BASE, sessao.token, l.estado);
      return;
    }
    buscar({ telefone: l.telefone || undefined, nome: l.nome || undefined });
  }

  function buscar(corpo) {
    if (!sessao) return; // sem login não há token: nunca chama o servidor
    var meu = ++seq;
    el('c-resultado').textContent = '';
    // o cartão da conversa ANTERIOR sai da tela já: enquanto o servidor responde, nenhum botão pode agir sobre o paciente errado
    conversaAtual = null;
    aviso('espera', 'Procurando a conversa…');
    mostrar(['aviso']);
    // NÃO se reaproveita escolha pelo NOME do cabeçalho: dois pacientes «Maria» são dois pacientes, e o botão agiria no errado. Nome sozinho sempre pergunta.
    Api.conversa(BASE, sessao.token, corpo).then(function (r) {
      if (meu !== seq) return;
      if (tratarErro(r)) return;
      if (!r.ok || !r.corpo) {
        aviso('erro', Visao.mensagemDeErro(r.ok ? { status: 502 } : r));
        return mostrar(['aviso', 'manual']);
      }
      desenhar(r.corpo);
    });
  }

  function desenhar(c) {
    if (c.candidatos && c.candidatos.length) {
      var ul = el('lista-candidatos');
      limpar(ul);
      c.candidatos.forEach(function (x) {
        var li = document.createElement('li');
        var b = document.createElement('button');
        b.type = 'button';
        b.textContent = x.nome + (x.telefoneFinal ? ' · final ' + x.telefoneFinal : '');
        b.addEventListener('click', function () {
          buscar({ conversa: x.conversa });
        });
        li.appendChild(b);
        ul.appendChild(li);
      });
      return mostrar(['candidatos', 'manual']);
    }
    if (!c.achado) {
      var f = Visao.linhasDaFranquia(c.franquia);
      el('sem-cartao-texto').textContent = Visao.rotuloDoTipo(c.tipo, 'Contato') + ': ainda não tem conversa neste CRM. ' + f.map(function (x) { return x.rotulo + ': ' + x.valor + '.'; }).join(' ');
      conversaAtual = null;
      return mostrar(['sem-cartao', 'manual']);
    }
    var cartao = c.cartao;
    conversaAtual = cartao.conversa.id;
    // o final do telefone é a conferência visual de que o cartão é da pessoa certa (dois pacientes com o mesmo nome)
    el('c-nome').textContent = (cartao.contato.nome || 'Contato sem nome') + (cartao.contato.telefoneFinal ? ' · final ' + cartao.contato.telefoneFinal : '');
    el('c-tipo').textContent = Visao.rotuloDoTipo(c.tipo);
    el('c-etapa').textContent = 'Etapa: ' + (cartao.etapa || 'sem etapa');
    var dl = el('c-dados');
    limpar(dl);
    var linhas = [];
    if (cartao.etapaTratamento) linhas.push({ rotulo: 'Tratamento (CRM)', valor: cartao.etapaTratamento });
    if (cartao.situacaoConsulta) linhas.push({ rotulo: 'Consulta (CRM)', valor: cartao.situacaoConsulta });
    if (cartao.conversa.atendente) linhas.push({ rotulo: 'Atendente', valor: cartao.conversa.atendente });
    linhas = linhas.concat(Visao.linhasDaFranquia(c.franquia));
    linhas.forEach(function (x) {
      var dt = document.createElement('dt');
      dt.textContent = x.rotulo;
      var dd = document.createElement('dd');
      dd.textContent = x.valor;
      dl.appendChild(dt);
      dl.appendChild(dd);
    });
    pintarIa(cartao.ia);
    pintarSinais(c.sinais);
    mostrar(['cartao']);
  }

  function pintarIa(ia) {
    var linha = Visao.linhaDaIa(ia);
    var p = el('c-ia');
    p.textContent = linha.texto;
    p.className = 'ia ' + linha.estado;
    el('b-pausar').disabled = false; // cartão novo: os botões de pausa começam livres (o «Lead/Agendou» vêm do servidor, em pintarSinais)
    el('b-religar').disabled = false;
    var pausada = !!(ia && ia.pausadaNaConversa);
    el('b-pausar').hidden = pausada;
    el('b-religar').hidden = !pausada;
  }

  /** Os botões «Lead qualificado» e «Agendou» só aparecem se o servidor liberou (chave da unidade); mostram o que já foi enviado. */
  function pintarSinais(sinais) {
    var visivel = !!(sinais && sinais.disponivel);
    var lead = Visao.botaoDoSinal('Lead qualificado', sinais && sinais.lead_qualificado);
    var ag = Visao.botaoDoSinal('Agendou', sinais && sinais.agendou);
    [['b-lead', lead], ['b-agendou', ag]].forEach(function (par) {
      var b = el(par[0]);
      b.hidden = !visivel;
      b.textContent = par[1].texto;
      b.disabled = par[1].desabilitado;
    });
  }

  function resultado(texto, erro) {
    var r = el('c-resultado');
    r.textContent = texto;
    r.className = 'resultado' + (erro ? ' erro' : '');
  }

  function acao(botao, chamada, ok) {
    return function () {
      if (!conversaAtual || !sessao) return;
      var id = conversaAtual;
      var tk = sessao.token;
      botao.disabled = true;
      chamada(id).then(function (r) {
        if (tratarErro(r, tk)) return;
        // a pessoa já mudou de conversa: este resultado é de outra tela, não pinta nela, e o botão (que agora é de outra conversa) não é mexido aqui
        if (id !== conversaAtual) return;
        botao.disabled = false;
        if (!r.ok) return resultado(r.status === 404 && r.corpo && r.corpo.error === 'rota_indisponivel' ? 'Este botão ainda não está liberado.' : Visao.mensagemDeErro(r), true);
        ok(r.corpo);
      });
    };
  }

  function ligar() {
    el('b-pausar').addEventListener('click', acao(el('b-pausar'), function (id) { return Api.pausar(BASE, sessao.token, id); }, function (c) { pintarIa(c.ia); resultado('IA pausada nesta conversa.'); }));
    el('b-religar').addEventListener('click', acao(el('b-religar'), function (id) { return Api.religar(BASE, sessao.token, id); }, function (c) { pintarIa(c.ia); resultado('IA religada nesta conversa.'); }));
    el('b-lead').addEventListener('click', acao(el('b-lead'), function (id) { return Api.sinal(BASE, sessao.token, id, 'lead_qualificado'); }, function (c) { resultado(c.mensagem || 'Registrado.'); pintarSinais(c.sinais); }));
    el('b-agendou').addEventListener('click', acao(el('b-agendou'), function (id) { return Api.sinal(BASE, sessao.token, id, 'agendou'); }, function (c) { resultado(c.mensagem || 'Registrado.'); pintarSinais(c.sinais); }));
    el('digitar').addEventListener('click', function () {
      if (!sessao) return;
      el('manual').hidden = false;
      el('f-telefone').focus();
    });
    el('buscar').addEventListener('click', function () {
      var t = el('f-telefone').value;
      if (!t.trim()) return;
      buscar({ telefone: t });
    });
    el('sair').addEventListener('click', function () {
      var s = sessao;
      esquecerATela(); // já: uma busca em andamento não pode pôr o cartão por cima da tela de entrada
      apagarSessao().then(function () {
        mostrarEntrar();
        if (!s) return;
        Api.sair(BASE, s.token).then(function (r) {
          // sem internet o servidor não soube: a sessão dele morre sozinha em 7 dias, e a Doutor Digital pode revogar antes
          if (!r.ok && r.status !== 401) aviso('erro', 'Saí daqui, mas não consegui avisar o servidor (sem conexão?). Se este computador é de uso compartilhado, peça à Doutor Digital para encerrar a sessão.');
          if (!r.ok && r.status !== 401) mostrar(['entrar', 'aviso']);
        });
      });
    });
    el('form-entrar').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var unidade = el('f-unidade').value.trim().toLowerCase();
      Api.entrar(BASE, unidade, el('f-email').value.trim(), el('f-senha').value).then(function (r) {
        el('f-senha').value = '';
        if (!r.ok) {
          return mostrarEntrar(r.status === 401 ? 'E-mail, senha ou unidade não conferem.' : r.status === 429 ? 'Muitas tentativas. Espere alguns minutos.' : Visao.mensagemDeErro(r));
        }
        // 200 sem o que a sessão precisa (proxy, página de erro, servidor antigo): não guarda meia sessão
        var c = r.corpo;
        if (!c || typeof c.token !== 'string' || !c.token || !c.unidade || typeof c.unidade.nome !== 'string' || typeof c.unidade.slug !== 'string' || !c.usuario || (c.usuario.nome != null && typeof c.usuario.nome !== 'string') || !Number.isFinite(Date.parse(c.expiraEm))) return mostrarEntrar(Visao.mensagemDeErro({ ok: false, status: 502 }));
        guardarSessao({ token: c.token, expiraEm: c.expiraEm, unidade: c.unidade.nome, slug: c.unidade.slug, nome: c.usuario.nome || '' }).then(iniciar);
      });
    });
  }

  function iniciar() {
    el('sair').hidden = false;
    el('digitar').hidden = false;
    el('unidade').textContent = sessao.unidade;
    mostrar(['aviso']);
    aviso('espera', 'Procurando a conversa aberta…');
    pedirLeitura();
  }

  // a aba do WhatsApp mudou de conversa sem o painel ouvir (painel recém-aberto)
  chrome.tabs.onActivated.addListener(function () { if (sessao) pedirLeitura(); });

  ligar();
  chrome.storage.local.get(['sessao'], function (d) {
    var s = d.sessao;
    el('f-unidade').value = (s && s.slug) || self.DD_CONFIG.UNIDADE_PADRAO || '';
    if (s && s.token && Date.parse(s.expiraEm) > Date.now()) {
      sessao = s;
      iniciar();
    } else {
      if (s && s.token) apagarSessao(); // vencida: o token velho não fica em disco à espera do próximo usuário (o servidor já a considera vencida)
      mostrarEntrar();
    }
  });
})();
