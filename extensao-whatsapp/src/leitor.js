/**
 * Lê do DOM do WhatsApp Web SÓ qual conversa está aberta: nome/telefone do cabeçalho e, se aberto, do painel «Dados do contato».
 * Função PURA sobre um `document` (ou elemento): não escreve, não clica, não foca, não lê mensagem nem lista de conversas, não faz rede.
 *
 * Devolve sempre um destes estados — a diferença entre «nada aberto» (normal) e «o WhatsApp mudou» (erro) é o que deixa a extensão AVISAR:
 *   { estado: 'nenhuma' }                              nenhuma conversa aberta (normal)
 *   { estado: 'ok', nome, telefone, fonte }            achou (nome e/ou telefone; `fonte`: 'cabecalho' | 'painel_contato')
 *   { estado: 'sem_cabecalho' }                        há conversa aberta mas o cabeçalho não está onde se espera  → DOM mudou
 *   { estado: 'sem_nome' }                             há cabeçalho mas nenhum texto de nome/número                → DOM mudou
 */
(function (raiz, fabrica) {
  var api = fabrica(typeof module === 'object' && module.exports ? require('./seletores.js') : raiz.DDSeletores);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.DDLeitor = api;
})(typeof self !== 'undefined' ? self : this, function (S) {
  'use strict';

  function texto(el) {
    if (!el) return '';
    var t = el.getAttribute && el.getAttribute('title');
    var v = (t && t.trim()) || (el.textContent || '').trim();
    // o WhatsApp envolve números em marcas de direção (U+200E/U+200F, U+202A–202E, U+2066–2069) e usa hífens especiais (U+2010–2015, U+2212)
    return v.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 120);
  }

  function soDigitos(s) {
    return String(s || '').replace(/\D/g, '');
  }

  function ehTelefone(s) {
    return S.TELEFONE.test(String(s || '').trim()) && soDigitos(s).length >= 10 && soDigitos(s).length <= 15;
  }

  /** O primeiro seletor da lista que tenha um elemento COM texto dentro de `raiz`. */
  function primeiroComTexto(raiz, seletores) {
    for (var i = 0; i < seletores.length; i++) {
      var achados = raiz.querySelectorAll(seletores[i]);
      var filtrar = i >= S.NOME_CABECALHO_ESPECIFICOS; // «online»/«digitando…» só se confunde com nome nos seletores genéricos
      for (var j = 0; j < achados.length; j++) {
        var t = texto(achados[j]);
        if (t && !(filtrar && S.TEXTO_DE_STATUS.test(t))) return t;
      }
    }
    return '';
  }

  /** Nome normalizado para comparar: sem acento, sem caixa, espaços únicos. */
  function normalizarNome(s) {
    return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  /**
   * IGUAL depois de normalizar, nunca «começa com»: «Maria» não é «Maria Souza». Na dúvida o telefone do painel NÃO vale e o painel cai na pergunta
   * («Qual é o paciente?»), o lado seguro: telefone da pessoa errada abriria o cartão errado e os botões agiriam nele.
   */
  function mesmoNome(a, b) {
    var x = normalizarNome(a);
    return !!x && x === normalizarNome(b);
  }

  /**
   * O número no painel «Dados do contato», se a pessoa o abriu. Só procura DENTRO do painel, e só vale se o painel é do MESMO contato do cabeçalho
   * (o nome dele aparece no painel): na troca de conversa o painel ainda aberto da anterior mostraria o telefone da pessoa errada.
   */
  function telefoneDoPainel(doc, nome) {
    for (var i = 0; i < S.PAINEL_CONTATO.length; i++) {
      var painel = doc.querySelector(S.PAINEL_CONTATO[i]);
      if (!painel) continue;
      if (S.PAINEL_DE_GRUPO.test(painel.textContent || '')) continue; // painel de grupo: números de participantes não são o telefone da conversa
      var textos = painel.querySelectorAll(S.TEXTO_NO_PAINEL_CONTATO);
      var achados = [];
      for (var j = 0; j < textos.length && j < 40; j++) achados.push(texto(textos[j]));
      if (!achados.some(function (t) { return mesmoNome(t, nome); })) continue; // painel de OUTRA conversa (ou ainda não atualizou): nada daqui vale
      for (var k = 0; k < achados.length; k++) if (ehTelefone(achados[k])) return soDigitos(achados[k]);
    }
    return '';
  }

  function lerConversa(doc) {
    var painel = doc.querySelector(S.PAINEL_CONVERSA);
    if (!painel) return { estado: 'nenhuma' };
    var cabecalho = doc.querySelector(S.CABECALHO);
    if (!cabecalho) return { estado: 'sem_cabecalho' };
    var nome = primeiroComTexto(cabecalho, S.NOME_CABECALHO);
    if (!nome) return { estado: 'sem_nome' };
    // contato fora da agenda aparece com o NÚMERO no lugar do nome
    if (ehTelefone(nome)) return { estado: 'ok', nome: null, telefone: soDigitos(nome), fonte: 'cabecalho' };
    var tel = telefoneDoPainel(doc, nome);
    return { estado: 'ok', nome: nome, telefone: tel || null, fonte: tel ? 'painel_contato' : 'cabecalho' };
  }

  /** Duas leituras são «a mesma conversa»? (o painel só reage quando muda) */
  function mesmaLeitura(a, b) {
    if (!a || !b) return false;
    return a.estado === b.estado && (a.nome || '') === (b.nome || '') && (a.telefone || '') === (b.telefone || '');
  }

  return { lerConversa: lerConversa, mesmaLeitura: mesmaLeitura, ehTelefone: ehTelefone };
});
