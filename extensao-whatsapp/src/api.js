/**
 * A conversa da extensão com o NOSSO servidor (e só com ele). Roda no painel e nas opções — nunca dentro do WhatsApp Web.
 * O que sai: telefone/nome da conversa aberta e o id da conversa que a pessoa escolheu. Nada de texto de mensagem.
 */
(function (raiz, fabrica) {
  var api = fabrica();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.DDApi = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var TEMPO_MS = 20000;

  /** Chama o servidor. Nunca lança: devolve { ok, status, corpo } (status 0 = sem rede/tempo esgotado). */
  async function chamar(base, metodo, caminho, token, corpo, fetchFn) {
    var f = fetchFn || fetch;
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var t = ctl ? setTimeout(function () { ctl.abort(); }, TEMPO_MS) : null;
    try {
      var r = await f(base + '/api/extensao' + caminho, {
        method: metodo,
        headers: Object.assign({ Accept: 'application/json' }, corpo ? { 'Content-Type': 'application/json' } : {}, token ? { Authorization: 'Bearer ' + token } : {}),
        body: corpo ? JSON.stringify(corpo) : undefined,
        credentials: 'omit',
        signal: ctl ? ctl.signal : undefined,
      });
      var json = null;
      try { json = await r.json(); } catch (e) { json = null; }
      return { ok: r.ok, status: r.status, corpo: json };
    } catch (e) {
      return { ok: false, status: 0, corpo: null };
    } finally {
      if (t) clearTimeout(t);
    }
  }

  return {
    entrar: function (base, unidade, email, senha, f) { return chamar(base, 'POST', '/login', null, { unidade: unidade, email: email, senha: senha }, f); },
    sair: function (base, token, f) { return chamar(base, 'POST', '/logout', token, null, f); },
    eu: function (base, token, f) { return chamar(base, 'GET', '/eu', token, null, f); },
    conversa: function (base, token, pedido, f) { return chamar(base, 'POST', '/conversa', token, pedido, f); },
    pausar: function (base, token, conversa, f) { return chamar(base, 'POST', '/pausa', token, { conversa: conversa }, f); },
    // DELETE: o id vai também na query (proxy que descarta o corpo do DELETE não pode virar «conversa não encontrada»)
    religar: function (base, token, conversa, f) { return chamar(base, 'DELETE', '/pausa?conversa=' + encodeURIComponent(conversa), token, { conversa: conversa }, f); },
    sinal: function (base, token, conversa, tipo, f) { return chamar(base, 'POST', '/sinal', token, { conversa: conversa, tipo: tipo }, f); },
    saude: function (base, token, motivo, f) { return chamar(base, 'POST', '/saude', token, { motivo: motivo }, f); },
  };
});
