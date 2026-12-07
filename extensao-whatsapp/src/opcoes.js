'use strict';
(function () {
  var base = self.DD_CONFIG.BASE;
  var el = function (id) { return document.getElementById(id); };

  chrome.storage.local.get(['sessao'], function (d) {
    var s = d.sessao;
    var valida = !!(s && s.token && Date.parse(s.expiraEm) > Date.now()); // o painel também só aceita sessão dentro do prazo
    el('o-unidade').textContent = valida ? s.unidade : '—';
    el('o-estado').textContent = valida ? 'Você está dentro. A sessão vale até ' + new Date(s.expiraEm).toLocaleDateString('pt-BR') + '.' : s && s.token ? 'A sessão venceu. Abra o painel e entre de novo.' : 'Você não está dentro. Abra o painel e entre.';
  });

  el('o-sair').addEventListener('click', function () {
    chrome.storage.local.get(['sessao'], function (d) {
      var s = d.sessao;
      var depois = function () { chrome.storage.local.remove(['sessao', 'escolhas'], function () { location.reload(); }); };
      if (s && s.token) self.DDApi.sair(base, s.token).then(depois); else depois();
    });
  });
})();
