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
  var leitura = null; // a última leitura da conversa aberta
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
    return new Promise(function (r) { chrome.storage.local.remove(['sessao'], r); });
  }

  function mostrarEntrar(mensagem) {
    el('sair').hidden = true;
    el('unidade').textContent = '';
    mostrar(mensagem ? ['entrar', 'aviso'] : ['entrar']);
    if (mensagem) aviso('erro', mensagem);
  }

  /** Resposta do servidor: sessão que caiu volta para a tela de entrada; o resto vira mensagem. Devolve true se tratou. */
  function tratarErro(r) {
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

  var porNome = {}; // escolhas desta instalação: nome do cabeçalho → id da conversa do CRM (o servidor confere a cada uso)

  function aoLer(l) {
    leitura = l;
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
    buscar({ telefone: l.telefone || undefined, nome: l.nome || undefined }, l);
  }

  function buscar(corpo, l) {
    var meu = ++seq;
    el('c-resultado').textContent = '';
    // o cartão da conversa ANTERIOR sai da tela já: enquanto o servidor responde, nenhum botão pode agir sobre o paciente errado
    conversaAtual = null;
    aviso('espera', 'Procurando a conversa…');
    mostrar(['aviso']);
    var lembrada = l && l.nome && !l.telefone ? porNome[l.nome] : null;
    var pedido = lembrada ? { conversa: lembrada } : corpo;
    Api.conversa(BASE, sessao.token, pedido).then(function (r) {
      if (meu !== seq) return;
      if (tratarErro(r)) return;
      // a escolha lembrada não vale mais (conversa sumiu, juntou, outra clínica): esquece e busca de novo como na primeira vez
      if (lembrada && (!r.ok || !r.corpo || !r.corpo.achado)) {
        delete porNome[l.nome];
        return buscar(corpo, null);
      }
      if (!r.ok || !r.corpo) {
        aviso('erro', Visao.mensagemDeErro(r.ok ? { status: 502 } : r));
        return mostrar(['aviso', 'manual']);
      }
      desenhar(r.corpo, l);
    });
  }

  function desenhar(c, l) {
    if (c.candidatos && c.candidatos.length) {
      var ul = el('lista-candidatos');
      limpar(ul);
      c.candidatos.forEach(function (x) {
        var li = document.createElement('li');
        var b = document.createElement('button');
        b.type = 'button';
        b.textContent = x.nome + (x.telefoneFinal ? ' · final ' + x.telefoneFinal : '');
        b.addEventListener('click', function () {
          if (l && l.nome) porNome[l.nome] = x.conversa;
          buscar({ conversa: x.conversa }, null);
        });
        li.appendChild(b);
        ul.appendChild(li);
      });
      return mostrar(['candidatos', 'manual']);
    }
    if (!c.achado) {
      var f = Visao.linhasDaFranquia(c.franquia);
      el('sem-cartao-texto').textContent = (c.tipo === 'paciente' ? 'Paciente' : c.tipo === 'lead' ? 'Lead novo' : 'Contato') + ': ainda não tem conversa neste CRM. ' + f.map(function (x) { return x.rotulo + ': ' + x.valor + '.'; }).join(' ');
      conversaAtual = null;
      return mostrar(['sem-cartao', 'manual']);
    }
    var cartao = c.cartao;
    conversaAtual = cartao.conversa.id;
    el('c-nome').textContent = cartao.contato.nome || 'Contato sem nome';
    el('c-tipo').textContent = c.tipo === 'paciente' ? 'Paciente' : 'Lead novo';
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
      botao.disabled = true;
      chamada(id).then(function (r) {
        botao.disabled = false;
        if (tratarErro(r)) return;
        if (id !== conversaAtual) return; // a pessoa já mudou de conversa: este resultado é de outra tela, não pinta nela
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
    el('digitar').addEventListener('click', function () { el('manual').hidden = false; el('f-telefone').focus(); });
    el('buscar').addEventListener('click', function () {
      var t = el('f-telefone').value;
      if (!t.trim()) return;
      buscar({ telefone: t }, null);
    });
    el('sair').addEventListener('click', function () {
      var s = sessao;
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
        guardarSessao({ token: r.corpo.token, expiraEm: r.corpo.expiraEm, unidade: r.corpo.unidade.nome, slug: r.corpo.unidade.slug, nome: r.corpo.usuario.nome }).then(iniciar);
      });
    });
  }

  function iniciar() {
    el('sair').hidden = false;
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
      mostrarEntrar();
    }
  });
})();
