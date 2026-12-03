/**
 * Roda DENTRO do WhatsApp Web (só web.whatsapp.com). Faz UMA coisa: ler qual conversa está aberta (`leitor.js`) e avisar a extensão quando mudar.
 *
 * REGRAS DURAS (risco de banimento do número) — conferidas por `testes/regras.test.js`:
 *  - NUNCA envia mensagem, clica, digita, foca nem dispara evento na página;
 *  - NUNCA lê o texto das mensagens nem a lista de conversas (o leitor só olha o cabeçalho e o painel «Dados do contato»);
 *  - NÃO faz rede: nada sai daqui por fetch/XHR. O que vai ao nosso servidor sai do painel/service worker, e é só telefone/nome da conversa aberta;
 *  - o observador de mudanças NÃO lê o que mudou (nem os registros): só agenda uma nova leitura do cabeçalho, no máximo a cada 400 ms.
 */
(function () {
  'use strict';
  if (window.__ddConteudo) return;
  window.__ddConteudo = true;

  var Leitor = self.DDLeitor;
  var Seletores = self.DDSeletores;
  var ultima = null;
  var ultimoCabecalho = null; // o ELEMENTO do cabeçalho da última leitura enviada: trocar de conversa costuma trocar o elemento
  var agendado = null;
  var falhasSeguidas = 0;

  function enviar(leitura) {
    try {
      chrome.runtime.sendMessage({ tipo: 'leitura', leitura: leitura });
    } catch (e) {
      // a extensão foi atualizada/recarregada com a aba aberta: este script ficou órfão. Para de observar; a aba precisa ser recarregada.
      parar();
    }
  }

  /** Uma leitura; null = leitura ruim ainda sem as 3 seguidas (o WhatsApp pode montar a tela aos poucos: só vale «mudou o DOM» depois de 3). */
  function medir() {
    var l = Leitor.lerConversa(document);
    if (l.estado === 'sem_cabecalho' || l.estado === 'sem_nome') {
      falhasSeguidas++;
      if (falhasSeguidas < 3) return null;
    } else {
      falhasSeguidas = 0;
    }
    return l;
  }

  function ler() {
    var l = medir();
    if (!l) return;
    // duas conversas com o MESMO nome («Maria» e «Maria») dão a mesma leitura: o que as distingue é o cabeçalho ser outro elemento (a conversa foi remontada).
    // Só o ELEMENTO é comparado (nunca o conteúdo): errar para o lado de reenviar só faz o painel perguntar de novo.
    var cab = document.querySelector(Seletores.CABECALHO);
    var remontou = cab !== ultimoCabecalho;
    if (Leitor.mesmaLeitura(ultima, l) && !remontou) return;
    ultima = l;
    ultimoCabecalho = cab;
    enviar(l);
  }

  function agendar() {
    if (agendado) return;
    agendado = setTimeout(function () {
      agendado = null;
      ler();
    }, 400);
  }

  var observador = new MutationObserver(agendar); // ignora de propósito os registros: só dispara a releitura do cabeçalho
  function parar() {
    observador.disconnect();
    if (agendado) clearTimeout(agendado);
  }

  observador.observe(document.body, { childList: true, subtree: true });
  ler();

  // o painel (ao abrir) pede a leitura de agora: a resposta É a leitura (não manda a mesma coisa duas vezes), com a mesma regra das 3 leituras ruins
  chrome.runtime.onMessage.addListener(function (msg, _quem, responder) {
    if (msg && msg.tipo === 'ler-agora') {
      var l = medir();
      if (l) {
        ultima = l;
        ultimoCabecalho = document.querySelector(Seletores.CABECALHO);
      } else {
        // a tela está montando: o painel recebe «lendo» AGORA e a leitura boa vem depois por mensagem (releitura agendada; `ultima` zerada para ela não ser tida como repetida)
        ultima = null;
        agendar();
      }
      // leitura ruim ainda sem as 3 seguidas: devolve «lendo» (a tela está montando), NUNCA a conversa anterior — o cartão não pode ser o do paciente que já saiu
      responder(l || { estado: 'lendo' });
    }
    return false;
  });
})();
